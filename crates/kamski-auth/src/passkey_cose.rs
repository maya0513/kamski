//! COSE public-key decoding and the WebAuthn data shapes around
//! it: attested credential data, client data, and signature
//! verification dispatch (ES256/RS256 only, spec A-20).

use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::cbor::{Cbor, decode, decode_prefix};
use crate::endpoint_common::b64url_decode;
use crate::p256::{P256Point, verify_es256};
use crate::passkey::{PasskeyError, check_authenticator_data, check_der_ecdsa_signature};
use crate::rsa_verify::{RsaPublicKey, verify_rs256};
use crate::util::constant_time_eq;

pub const COSE_ALG_ES256: i64 = -7;
pub const COSE_ALG_RS256: i64 = -257;

/// A decoded credential public key.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CosePublicKey {
    Es256(P256Point),
    Rs256(RsaPublicKey),
}

impl CosePublicKey {
    pub fn algorithm(&self) -> i64 {
        match self {
            CosePublicKey::Es256(_) => COSE_ALG_ES256,
            CosePublicKey::Rs256(_) => COSE_ALG_RS256,
        }
    }
}

fn malformed(reason: impl Into<String>) -> PasskeyError {
    PasskeyError::MalformedAuthenticatorData(reason.into())
}

fn int_value(value: &Cbor) -> Option<i64> {
    match value {
        Cbor::UInt(n) => i64::try_from(*n).ok(),
        Cbor::NInt(n) => Some(*n),
        _ => None,
    }
}

/// Decode a COSE_Key map. Only EC2/P-256 with ES256 and RSA with
/// RS256 are accepted, with exactly the labels those key types
/// define; anything else (unknown labels, duplicates, a mismatched
/// kty/alg/crv, off-curve coordinates) is rejected.
pub fn decode_cose_public_key(bytes: &[u8]) -> Result<CosePublicKey, PasskeyError> {
    let (key, consumed) = decode_cose_public_key_prefix(bytes)?;
    if consumed != bytes.len() {
        return Err(malformed("trailing bytes after the COSE public key"));
    }
    Ok(key)
}

/// As `decode_cose_public_key`, for the key embedded in attested
/// credential data followed by optional extensions. Answers the
/// key and the bytes it occupied.
pub fn decode_cose_public_key_prefix(bytes: &[u8]) -> Result<(CosePublicKey, usize), PasskeyError> {
    let (value, consumed) =
        decode_prefix(bytes).map_err(|reason| malformed(format!("COSE public key: {reason}")))?;
    let Cbor::Map(entries) = value else {
        return Err(malformed("COSE public key is not a map"));
    };
    let mut kty = None;
    let mut alg = None;
    let mut negative: Vec<(i64, Cbor)> = Vec::new();
    for (label, value) in entries {
        let Some(label) = int_value(&label) else {
            return Err(malformed("COSE public key label is not an integer"));
        };
        match label {
            1 | 3 => {
                let slot = if label == 1 { &mut kty } else { &mut alg };
                if slot.is_some() {
                    return Err(malformed(format!("duplicate COSE label {label}")));
                }
                *slot =
                    Some(int_value(&value).ok_or_else(|| {
                        malformed(format!("COSE label {label} is not an integer"))
                    })?);
            }
            -3..=-1 => {
                if negative.iter().any(|(seen, _)| *seen == label) {
                    return Err(malformed(format!("duplicate COSE label {label}")));
                }
                negative.push((label, value));
            }
            other => {
                return Err(malformed(format!(
                    "COSE public key carries unknown label {other}"
                )));
            }
        }
    }
    let take = |negative: &Vec<(i64, Cbor)>, label: i64| {
        negative
            .iter()
            .find(|(seen, _)| *seen == label)
            .map(|(_, value)| value.clone())
    };
    let key = match (kty, alg) {
        (Some(2), Some(COSE_ALG_ES256)) => {
            // EC2: -1 crv (1 = P-256), -2 x, -3 y.
            if take(&negative, -1).as_ref().and_then(int_value) != Some(1) {
                return Err(malformed("EC2 key curve is not P-256 (crv 1)"));
            }
            let coordinate = |label: i64| -> Result<[u8; 32], PasskeyError> {
                match take(&negative, label) {
                    Some(Cbor::Bytes(bytes)) if bytes.len() == 32 => {
                        Ok(bytes.try_into().expect("32 bytes"))
                    }
                    _ => Err(malformed(format!(
                        "EC2 coordinate label {label} is not 32 bytes"
                    ))),
                }
            };
            let point = P256Point::from_coordinates(&coordinate(-2)?, &coordinate(-3)?)
                .ok_or_else(|| malformed("EC2 public key point is not on P-256"))?;
            CosePublicKey::Es256(point)
        }
        (Some(3), Some(COSE_ALG_RS256)) => {
            // RSA: -1 n, -2 e; no -3.
            if take(&negative, -3).is_some() {
                return Err(malformed("RSA key carries an EC2 label (-3)"));
            }
            let component = |label: i64| -> Result<Vec<u8>, PasskeyError> {
                match take(&negative, label) {
                    Some(Cbor::Bytes(bytes)) => Ok(bytes),
                    _ => Err(malformed(format!(
                        "RSA component label {label} is not a byte string"
                    ))),
                }
            };
            let key = RsaPublicKey::from_components(&component(-1)?, &component(-2)?).ok_or_else(
                || {
                    malformed(
                        "RSA public key is outside the accepted shape \
                         (2048-4096-bit odd modulus, odd exponent >= 3)",
                    )
                },
            )?;
            CosePublicKey::Rs256(key)
        }
        (Some(kty), Some(alg)) => {
            return Err(malformed(format!(
                "COSE key type {kty} with algorithm {alg} is not accepted; \
                 only EC2/P-256 ES256 (-7) and RSA RS256 (-257) credentials are"
            )));
        }
        _ => return Err(malformed("COSE public key needs kty (1) and alg (3)")),
    };
    Ok((key, consumed))
}

/// Attested credential data from registration authenticator data.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AttestedCredential {
    pub credential_id: Vec<u8>,
    pub public_key: CosePublicKey,
    /// The raw COSE key bytes, for storage; decode again at
    /// authentication time rather than trusting a stored shape.
    pub public_key_cose: Vec<u8>,
    pub sign_count: u32,
}

/// Parse registration authenticator data: the 37-byte head (rpIdHash,
/// flags, sign count checked against policy), then AAGUID,
/// credential id, and the COSE public key. The attested-credential
/// flag must be set; extensions, when flagged, must be one CBOR map
/// consuming the rest.
pub fn parse_attested_credential_data(
    auth_data: &[u8],
    rp_id: &str,
    require_user_verification: bool,
) -> Result<AttestedCredential, PasskeyError> {
    let head = check_authenticator_data(auth_data, rp_id, require_user_verification)?;
    if !head.attested_credential_data() {
        return Err(malformed(
            "registration authenticator data has no attested credential data",
        ));
    }
    // 37 head + 16 AAGUID + 2 credential-id length.
    if auth_data.len() < 55 {
        return Err(malformed(
            "attested credential data is shorter than AAGUID and credential id length",
        ));
    }
    let credential_id_len = usize::from(u16::from_be_bytes([auth_data[53], auth_data[54]]));
    if credential_id_len == 0 || credential_id_len > 1023 {
        return Err(malformed(format!(
            "credential id length {credential_id_len} is outside 1..=1023"
        )));
    }
    let key_start = 55 + credential_id_len;
    if auth_data.len() <= key_start {
        return Err(malformed(
            "attested credential data ends before the COSE public key",
        ));
    }
    let credential_id = auth_data[55..key_start].to_vec();
    let (public_key, consumed) = decode_cose_public_key_prefix(&auth_data[key_start..])?;
    let rest = &auth_data[key_start + consumed..];
    check_extensions(rest, head.extensions())?;
    Ok(AttestedCredential {
        credential_id,
        public_key,
        public_key_cose: auth_data[key_start..key_start + consumed].to_vec(),
        sign_count: head.sign_count,
    })
}

/// Assertion authenticator data: the head only, no attested
/// credential data, optional extensions. Answers the sign count.
pub fn check_assertion_authenticator_data(
    auth_data: &[u8],
    rp_id: &str,
    require_user_verification: bool,
) -> Result<u32, PasskeyError> {
    let head = check_authenticator_data(auth_data, rp_id, require_user_verification)?;
    if head.attested_credential_data() {
        return Err(malformed(
            "assertion authenticator data carries attested credential data",
        ));
    }
    check_extensions(&auth_data[37..], head.extensions())?;
    Ok(head.sign_count)
}

fn check_extensions(rest: &[u8], flagged: bool) -> Result<(), PasskeyError> {
    match (flagged, rest.is_empty()) {
        (false, true) => Ok(()),
        (false, false) => Err(malformed(
            "authenticator data has trailing bytes without the extensions flag",
        )),
        (true, _) => match decode(rest) {
            Ok(Cbor::Map(_)) => Ok(()),
            _ => Err(malformed("authenticator extensions are not one CBOR map")),
        },
    }
}

/// Client data as the browser produced it, checked against the
/// ceremony: type, challenge (constant-time), origin allowlist,
/// and no cross-origin ceremony.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClientData {
    pub ceremony_type: String,
    pub challenge: Vec<u8>,
    pub origin: String,
}

pub fn parse_client_data(
    client_data_json: &[u8],
    expected_type: &str,
    expected_challenge: &[u8],
    allowed_origins: &[String],
) -> Result<ClientData, PasskeyError> {
    let malformed = |reason: &str| PasskeyError::MalformedAttestation(reason.to_string());
    let value: Value = serde_json::from_slice(client_data_json)
        .map_err(|_| malformed("clientDataJSON is not JSON"))?;
    let ceremony_type = value
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(|| malformed("clientDataJSON has no type"))?;
    if ceremony_type != expected_type {
        return Err(malformed("clientDataJSON type does not match the ceremony"));
    }
    let challenge = value
        .get("challenge")
        .and_then(Value::as_str)
        .and_then(b64url_decode)
        .ok_or_else(|| malformed("clientDataJSON challenge is not base64url"))?;
    if expected_challenge.is_empty() || !constant_time_eq(&challenge, expected_challenge) {
        return Err(PasskeyError::ChallengeMismatch);
    }
    let origin = value
        .get("origin")
        .and_then(Value::as_str)
        .ok_or_else(|| malformed("clientDataJSON has no origin"))?;
    if !allowed_origins.iter().any(|allowed| allowed == origin) {
        return Err(malformed("clientDataJSON origin is not allowed"));
    }
    if value.get("crossOrigin").and_then(Value::as_bool) == Some(true) {
        return Err(malformed(
            "cross-origin passkey ceremonies are not accepted",
        ));
    }
    Ok(ClientData {
        ceremony_type: ceremony_type.to_string(),
        challenge,
        origin: origin.to_string(),
    })
}

/// Verify an assertion signature over
/// `authenticatorData || SHA-256(clientDataJSON)`.
pub fn verify_passkey_signature(
    public_key: &CosePublicKey,
    auth_data: &[u8],
    client_data_json: &[u8],
    signature: &[u8],
) -> Result<(), PasskeyError> {
    let mut signed = auth_data.to_vec();
    signed.extend_from_slice(&Sha256::digest(client_data_json));
    let digest: [u8; 32] = Sha256::digest(&signed).into();
    let valid = match public_key {
        CosePublicKey::Es256(point) => {
            check_der_ecdsa_signature(signature)?;
            let (r, s) = der_components(signature);
            verify_es256(point, &digest, &r, &s)
        }
        CosePublicKey::Rs256(key) => verify_rs256(key, &digest, signature),
    };
    if valid {
        Ok(())
    } else {
        Err(PasskeyError::MalformedSignature(
            "signature does not verify".to_string(),
        ))
    }
}

/// Split a shape-checked DER ECDSA signature into padded r and s.
fn der_components(signature: &[u8]) -> ([u8; 32], [u8; 32]) {
    let mut pos = 2;
    let mut components = [[0u8; 32]; 2];
    for component in components.iter_mut() {
        pos += 1; // integer tag
        let len = usize::from(signature[pos]);
        pos += 1;
        let integer = &signature[pos..pos + len];
        let integer = if integer.len() > 1 && integer[0] == 0 {
            &integer[1..]
        } else {
            integer
        };
        if integer.len() <= 32 {
            component[32 - integer.len()..].copy_from_slice(integer);
        }
        pos += len;
    }
    (components[0], components[1])
}
