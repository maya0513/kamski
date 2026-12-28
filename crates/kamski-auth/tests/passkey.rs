use kamski_auth::{
    PasskeyError, check_authenticator_data, check_challenge, check_cose_algorithm,
    check_der_ecdsa_signature, check_none_attestation, check_none_attestation_parts,
    parse_attestation_object, parse_authenticator_data,
};
use sha2::{Digest, Sha256};

fn cbor_text(text: &str) -> Vec<u8> {
    let mut out = vec![0x60 + text.len() as u8];
    out.extend_from_slice(text.as_bytes());
    out
}

fn cbor_bytes(bytes: &[u8]) -> Vec<u8> {
    let mut out = if bytes.len() < 24 {
        vec![0x40 + bytes.len() as u8]
    } else {
        vec![0x58, bytes.len() as u8]
    };
    out.extend_from_slice(bytes);
    out
}

fn attestation(fmt: &str, att_stmt: &[u8], auth_data: &[u8]) -> Vec<u8> {
    let mut out = vec![0xa3];
    out.extend(cbor_text("fmt"));
    out.extend(cbor_text(fmt));
    out.extend(cbor_text("attStmt"));
    out.extend_from_slice(att_stmt);
    out.extend(cbor_text("authData"));
    out.extend(cbor_bytes(auth_data));
    out
}

fn auth_data(rp_id: &str, flags: u8, sign_count: u32) -> Vec<u8> {
    let mut out = Sha256::digest(rp_id.as_bytes()).to_vec();
    out.push(flags);
    out.extend_from_slice(&sign_count.to_be_bytes());
    out
}

#[test]
fn none_attestation_with_empty_statement_is_accepted() {
    let data = auth_data("example.com", 0x45, 7);
    let object = attestation("none", &[0xa0], &data);
    assert_eq!(check_none_attestation(&object).unwrap(), data);
    let parsed = parse_attestation_object(&object).unwrap();
    assert_eq!(parsed.fmt, "none");
    assert!(parsed.att_stmt_empty);
    assert_eq!(parsed.auth_data, data);
    assert_eq!(check_none_attestation_parts("none", true), Ok(()));
}

#[test]
fn other_formats_and_non_empty_statements_are_rejected() {
    let data = auth_data("example.com", 0x45, 0);
    let packed = attestation("packed", &[0xa0], &data);
    assert_eq!(
        check_none_attestation(&packed),
        Err(PasskeyError::UnsupportedFormat("packed".to_string()))
    );
    // attStmt with one entry.
    let mut statement = vec![0xa1];
    statement.extend(cbor_text("sig"));
    statement.extend(cbor_bytes(&[1, 2, 3]));
    let non_empty = attestation("none", &statement, &data);
    assert_eq!(
        check_none_attestation(&non_empty),
        Err(PasskeyError::NonEmptyAttestationStatement)
    );
    assert!(check_none_attestation_parts("tpm", true).is_err());
    assert!(check_none_attestation_parts("none", false).is_err());
}

#[test]
fn malformed_attestation_objects_are_rejected() {
    let data = auth_data("example.com", 0x45, 0);
    let valid = attestation("none", &[0xa0], &data);

    let mut trailing = valid.clone();
    trailing.push(0x00);
    assert!(check_none_attestation(&trailing).is_err());

    // Indefinite-length map.
    assert!(check_none_attestation(&[0xbf, 0xff]).is_err());
    // Not a map.
    assert!(check_none_attestation(&[0x81, 0x01]).is_err());
    // Empty input.
    assert!(check_none_attestation(&[]).is_err());

    // Duplicate fmt key.
    let mut duplicate = vec![0xa4];
    duplicate.extend(cbor_text("fmt"));
    duplicate.extend(cbor_text("none"));
    duplicate.extend(cbor_text("fmt"));
    duplicate.extend(cbor_text("none"));
    duplicate.extend(cbor_text("attStmt"));
    duplicate.push(0xa0);
    duplicate.extend(cbor_text("authData"));
    duplicate.extend(cbor_bytes(&data));
    assert!(check_none_attestation(&duplicate).is_err());

    // Unknown key.
    let mut unknown = vec![0xa4];
    unknown.extend(cbor_text("fmt"));
    unknown.extend(cbor_text("none"));
    unknown.extend(cbor_text("attStmt"));
    unknown.push(0xa0);
    unknown.extend(cbor_text("authData"));
    unknown.extend(cbor_bytes(&data));
    unknown.extend(cbor_text("extra"));
    unknown.push(0x01);
    assert!(check_none_attestation(&unknown).is_err());

    // authData as text instead of bytes.
    let mut wrong_type = vec![0xa3];
    wrong_type.extend(cbor_text("fmt"));
    wrong_type.extend(cbor_text("none"));
    wrong_type.extend(cbor_text("attStmt"));
    wrong_type.push(0xa0);
    wrong_type.extend(cbor_text("authData"));
    wrong_type.extend(cbor_text("nope"));
    assert!(check_none_attestation(&wrong_type).is_err());
}

#[test]
fn authenticator_data_checks() {
    let data = auth_data("example.com", 0x01 | 0x04 | 0x40, 42);
    let parsed = parse_authenticator_data(&data).unwrap();
    assert!(parsed.user_present());
    assert!(parsed.user_verified());
    assert!(parsed.attested_credential_data());
    assert!(!parsed.extensions());
    assert_eq!(parsed.sign_count, 42);
    assert!(check_authenticator_data(&data, "example.com", true).is_ok());

    assert_eq!(
        check_authenticator_data(&data, "evil.example", true),
        Err(PasskeyError::RpIdHashMismatch)
    );
    let no_presence = auth_data("example.com", 0x04, 0);
    assert_eq!(
        check_authenticator_data(&no_presence, "example.com", false),
        Err(PasskeyError::UserPresenceMissing)
    );
    let no_verification = auth_data("example.com", 0x01, 0);
    assert_eq!(
        check_authenticator_data(&no_verification, "example.com", true),
        Err(PasskeyError::UserVerificationMissing)
    );
    assert!(check_authenticator_data(&no_verification, "example.com", false).is_ok());
    assert!(parse_authenticator_data(&data[..36]).is_err());
}

#[test]
fn algorithm_der_and_challenge_checks() {
    assert!(check_cose_algorithm(-7).is_ok());
    assert!(check_cose_algorithm(-257).is_ok());
    assert_eq!(
        check_cose_algorithm(-8),
        Err(PasskeyError::UnsupportedAlgorithm(-8))
    );

    // SEQUENCE { INTEGER 1, INTEGER 0x80 (with sign padding) }
    assert!(
        check_der_ecdsa_signature(&[0x30, 0x07, 0x02, 0x01, 0x01, 0x02, 0x02, 0x00, 0x80]).is_ok()
    );
    for bad in [
        &[][..],
        &[0x31, 0x00][..],                                     // not a sequence
        &[0x30, 0x03, 0x02, 0x01, 0x01][..],                   // one integer
        &[0x30, 0x06, 0x02, 0x01, 0x80, 0x02, 0x01, 0x01][..], // negative
        &[0x30, 0x07, 0x02, 0x02, 0x00, 0x01, 0x02, 0x01, 0x01][..], // non-minimal
        &[0x30, 0x06, 0x02, 0x01, 0x00, 0x02, 0x01, 0x01][..], // zero
        &[0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01, 0x00][..], // trailing
    ] {
        assert!(check_der_ecdsa_signature(bad).is_err(), "{bad:?}");
    }

    assert!(check_challenge(b"challenge", b"challenge").is_ok());
    assert_eq!(
        check_challenge(b"challenge", b"other"),
        Err(PasskeyError::ChallengeMismatch)
    );
    assert!(check_challenge(b"", b"").is_err());
}
