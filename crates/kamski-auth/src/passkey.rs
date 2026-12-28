//! Passkey (WebAuthn) pure checks: `none` attestation inspection
//! and the small validations around it. Only attestation format
//! `none` with an empty statement is accepted; other formats are
//! rejected rather than trusted unverified. COSE public-key
//! decoding, signature verification, and the ceremony endpoints are
//! assembled by the backend layer from these parts.

use std::fmt;

use sha2::{Digest, Sha256};

use crate::cbor::{Cbor, decode};
use crate::util::constant_time_eq;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PasskeyError {
    MalformedAttestation(String),
    /// An attestation format other than `none`.
    UnsupportedFormat(String),
    /// `none` attestation carrying a non-empty statement.
    NonEmptyAttestationStatement,
    MalformedAuthenticatorData(String),
    RpIdHashMismatch,
    UserPresenceMissing,
    UserVerificationMissing,
    UnsupportedAlgorithm(i64),
    MalformedSignature(String),
    ChallengeMismatch,
}

impl fmt::Display for PasskeyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PasskeyError::MalformedAttestation(reason) => {
                write!(f, "malformed attestation object: {reason}")
            }
            PasskeyError::UnsupportedFormat(format) => write!(
                f,
                "attestation format {format:?} is not accepted; only \"none\" \
                 attestation is verified, other formats are rejected rather \
                 than trusted"
            ),
            PasskeyError::NonEmptyAttestationStatement => {
                write!(f, "\"none\" attestation must carry an empty attStmt")
            }
            PasskeyError::MalformedAuthenticatorData(reason) => {
                write!(f, "malformed authenticator data: {reason}")
            }
            PasskeyError::RpIdHashMismatch => {
                write!(f, "authenticator data rpIdHash does not match the RP id")
            }
            PasskeyError::UserPresenceMissing => {
                write!(f, "authenticator data has no user-presence flag")
            }
            PasskeyError::UserVerificationMissing => {
                write!(f, "authenticator data has no user-verification flag")
            }
            PasskeyError::UnsupportedAlgorithm(alg) => write!(
                f,
                "COSE algorithm {alg} is not accepted; only ES256 (-7) and \
                 RS256 (-257) credentials are"
            ),
            PasskeyError::MalformedSignature(reason) => {
                write!(f, "malformed DER ECDSA signature: {reason}")
            }
            PasskeyError::ChallengeMismatch => {
                write!(f, "the presented challenge does not match the issued one")
            }
        }
    }
}

impl std::error::Error for PasskeyError {}

/// A decoded attestation object, before format policy is applied.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AttestationObject {
    pub fmt: String,
    pub att_stmt_empty: bool,
    pub auth_data: Vec<u8>,
}

/// Decode an attestation object: a CBOR map with exactly the keys
/// `fmt` (text), `attStmt` (map), and `authData` (bytes).
pub fn parse_attestation_object(bytes: &[u8]) -> Result<AttestationObject, PasskeyError> {
    let malformed = |reason: String| PasskeyError::MalformedAttestation(reason);
    let Cbor::Map(entries) = decode(bytes).map_err(malformed)? else {
        return Err(malformed("the attestation object is not a map".to_string()));
    };
    let mut fmt = None;
    let mut att_stmt_empty = None;
    let mut auth_data = None;
    for (key, value) in entries {
        let Cbor::Text(key) = key else {
            return Err(malformed("an attestation key is not text".to_string()));
        };
        let slot_taken = match key.as_str() {
            "fmt" => fmt.is_some(),
            "attStmt" => att_stmt_empty.is_some(),
            "authData" => auth_data.is_some(),
            other => {
                return Err(malformed(format!("unknown attestation key {other:?}")));
            }
        };
        if slot_taken {
            return Err(malformed(format!("duplicate attestation key {key:?}")));
        }
        match (key.as_str(), value) {
            ("fmt", Cbor::Text(text)) => fmt = Some(text),
            ("attStmt", Cbor::Map(statement)) => att_stmt_empty = Some(statement.is_empty()),
            ("authData", Cbor::Bytes(bytes)) => auth_data = Some(bytes),
            _ => {
                return Err(malformed(format!(
                    "attestation key {key:?} has the wrong type"
                )));
            }
        }
    }
    match (fmt, att_stmt_empty, auth_data) {
        (Some(fmt), Some(att_stmt_empty), Some(auth_data)) => Ok(AttestationObject {
            fmt,
            att_stmt_empty,
            auth_data,
        }),
        _ => Err(malformed(
            "the attestation object needs fmt, attStmt, and authData".to_string(),
        )),
    }
}

/// The format policy alone: `none` with an empty statement, nothing
/// else.
pub fn check_none_attestation_parts(fmt: &str, att_stmt_empty: bool) -> Result<(), PasskeyError> {
    if fmt != "none" {
        return Err(PasskeyError::UnsupportedFormat(fmt.to_string()));
    }
    if !att_stmt_empty {
        return Err(PasskeyError::NonEmptyAttestationStatement);
    }
    Ok(())
}

/// Decode and check a `none` attestation, returning its
/// authenticator data.
pub fn check_none_attestation(bytes: &[u8]) -> Result<Vec<u8>, PasskeyError> {
    let object = parse_attestation_object(bytes)?;
    check_none_attestation_parts(&object.fmt, object.att_stmt_empty)?;
    Ok(object.auth_data)
}

/// The fixed 37-byte head of authenticator data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthenticatorData {
    pub rp_id_hash: [u8; 32],
    pub flags: u8,
    pub sign_count: u32,
}

impl AuthenticatorData {
    pub fn user_present(&self) -> bool {
        self.flags & 0x01 != 0
    }

    pub fn user_verified(&self) -> bool {
        self.flags & 0x04 != 0
    }

    pub fn attested_credential_data(&self) -> bool {
        self.flags & 0x40 != 0
    }

    pub fn extensions(&self) -> bool {
        self.flags & 0x80 != 0
    }
}

pub fn parse_authenticator_data(bytes: &[u8]) -> Result<AuthenticatorData, PasskeyError> {
    if bytes.len() < 37 {
        return Err(PasskeyError::MalformedAuthenticatorData(format!(
            "authenticator data is {} bytes, shorter than the 37-byte head",
            bytes.len()
        )));
    }
    let mut rp_id_hash = [0u8; 32];
    rp_id_hash.copy_from_slice(&bytes[..32]);
    Ok(AuthenticatorData {
        rp_id_hash,
        flags: bytes[32],
        sign_count: u32::from_be_bytes(bytes[33..37].try_into().expect("four bytes")),
    })
}

/// Check authenticator data against the RP id and the required
/// user-presence / user-verification flags.
pub fn check_authenticator_data(
    bytes: &[u8],
    rp_id: &str,
    require_user_verification: bool,
) -> Result<AuthenticatorData, PasskeyError> {
    let data = parse_authenticator_data(bytes)?;
    let expected: [u8; 32] = Sha256::digest(rp_id.as_bytes()).into();
    if !constant_time_eq(&data.rp_id_hash, &expected) {
        return Err(PasskeyError::RpIdHashMismatch);
    }
    if !data.user_present() {
        return Err(PasskeyError::UserPresenceMissing);
    }
    if require_user_verification && !data.user_verified() {
        return Err(PasskeyError::UserVerificationMissing);
    }
    Ok(data)
}

/// COSE algorithm identifiers accepted for credentials: ES256 and
/// RS256 only.
pub fn check_cose_algorithm(alg: i64) -> Result<(), PasskeyError> {
    match alg {
        -7 | -257 => Ok(()),
        other => Err(PasskeyError::UnsupportedAlgorithm(other)),
    }
}

/// Strict DER shape of an ECDSA signature: a sequence of two
/// positive, minimally encoded integers and nothing else. This
/// checks the encoding only, not the signature itself.
pub fn check_der_ecdsa_signature(bytes: &[u8]) -> Result<(), PasskeyError> {
    let malformed = |reason: &str| PasskeyError::MalformedSignature(reason.to_string());
    let mut pos = 0;
    let take = |bytes: &[u8], pos: &mut usize| -> Result<u8, PasskeyError> {
        let byte = bytes
            .get(*pos)
            .copied()
            .ok_or_else(|| malformed("unexpected end of signature"))?;
        *pos += 1;
        Ok(byte)
    };
    if take(bytes, &mut pos)? != 0x30 {
        return Err(malformed("signature is not a DER sequence"));
    }
    let sequence_len = usize::from(take(bytes, &mut pos)?);
    if sequence_len & 0x80 != 0 {
        return Err(malformed("long-form DER length is not accepted"));
    }
    if pos + sequence_len != bytes.len() {
        return Err(malformed("sequence length does not cover the signature"));
    }
    for _ in 0..2 {
        if take(bytes, &mut pos)? != 0x02 {
            return Err(malformed("signature component is not a DER integer"));
        }
        let len = usize::from(take(bytes, &mut pos)?);
        if len == 0 || len & 0x80 != 0 || pos + len > bytes.len() {
            return Err(malformed("integer length is invalid"));
        }
        let integer = &bytes[pos..pos + len];
        if integer[0] & 0x80 != 0 {
            return Err(malformed("integer is negative"));
        }
        if len > 1 && integer[0] == 0 && integer[1] & 0x80 == 0 {
            return Err(malformed("integer is not minimally encoded"));
        }
        if integer.iter().all(|byte| *byte == 0) {
            return Err(malformed("integer is zero"));
        }
        pos += len;
    }
    if pos != bytes.len() {
        return Err(malformed("trailing bytes after the signature"));
    }
    Ok(())
}

/// Constant-time challenge comparison. An empty issued challenge
/// never matches.
pub fn check_challenge(expected: &[u8], presented: &[u8]) -> Result<(), PasskeyError> {
    if expected.is_empty() || !constant_time_eq(expected, presented) {
        return Err(PasskeyError::ChallengeMismatch);
    }
    Ok(())
}
