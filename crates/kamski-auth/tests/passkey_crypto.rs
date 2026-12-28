//! ES256/RS256 verification against OpenSSL-generated vectors:
//! key material and signatures produced by `openssl` over the
//! message "kamski passkey test message", embedded here so the
//! hand-rolled verification is pinned to an independent
//! implementation.

use kamski_auth::{
    CosePublicKey, P256Point, RsaPublicKey, decode_cose_public_key, verify_es256, verify_rs256,
};
use sha2::{Digest, Sha256};

fn hex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}

fn digest() -> [u8; 32] {
    Sha256::digest(b"kamski passkey test message").into()
}

const EC_X: &str = "6a3fad9ff3b253925f208b9209b7b08e481e5bc398ea0c82e872a531b3c82933";
const EC_Y: &str = "1c1a9b135ebee5c3e32955872a3c5d0312a5d45b46d6056cc98c94eac30e5d59";
// DER signature from openssl dgst -sha256 -sign.
const EC_SIG: &str = "3045022066849a4c5be5d23b72b2b7818ccf32de0e671a0040716880b6695755ec0add37022100fb7f841a41afadf465350e8c1011cbb4401938d8e819c18b75203c73e2f4bd9e";

#[test]
fn es256_openssl_vector_verifies_and_tampering_fails() {
    let x: [u8; 32] = hex(EC_X).try_into().unwrap();
    let y: [u8; 32] = hex(EC_Y).try_into().unwrap();
    let point = P256Point::from_coordinates(&x, &y).unwrap();
    let signature = hex(EC_SIG);
    // DER: 30 len 02 20 r 02 21 00 s
    let r: [u8; 32] = signature[4..36].try_into().unwrap();
    let s: [u8; 32] = signature[39..71].try_into().unwrap();
    assert!(verify_es256(&point, &digest(), &r, &s));

    let mut bad_digest = digest();
    bad_digest[0] ^= 1;
    assert!(!verify_es256(&point, &bad_digest, &r, &s));
    let mut bad_s = s;
    bad_s[31] ^= 1;
    assert!(!verify_es256(&point, &digest(), &r, &bad_s));
    assert!(!verify_es256(&point, &digest(), &[0u8; 32], &s));
    assert!(!verify_es256(&point, &digest(), &r, &[0xffu8; 32]));

    // Off-curve and out-of-field points are rejected at decode.
    let mut bad_y = y;
    bad_y[31] ^= 1;
    assert!(P256Point::from_coordinates(&x, &bad_y).is_none());
    assert!(P256Point::from_coordinates(&[0xffu8; 32], &y).is_none());
}

pub const RSA_MODULUS: &str = "9475c50450af081044ba8f93e9646c1a844c27b65bb71d046fe90da697a45584892b913cefd6c9c5ed764f0cb63e168b48cf77ba660c41229731e9f4b1ab258496029ae11ddf12ccd20fdcc00dd36578d2378a228243869e6af4a5a7ec2cacc6b6e98c8f3c3032381499edd2d47bea954c8fb6a98d6628d0664e65d784f5ea8173b862209e2311907db1efccd561cbb0578ce47372bbc53adecabf7a3af84d3ba9d79bf5975bdfc919a75ac63386ddfd28be38f47ee31ec3154279b9a9856fc692a0e423705a17d1e05c808d376e43257a062b44ae4ec7b4e8adedf4d8776c02d7551530adc2f3bebc1f44364978b7bc39df2fdf47f6fbdb9ed654d2414d0b45";
const RSA_SIG: &str = "1e241f1794e87180f54cccb5645c731b3c573748edc075d36338846516bea4f8ee18cc6787dca430e0779eee6a854671c9742de3d67d98d272d801a1faeba38e47206894f38ff4e8b8847b816f869cc773548f8f0b5f594424dbda236b28c2562df1dd857d63546242cbe093c2b41cb5fe1a122363ea42822ccd422e2846894fdb4329c74f5579ececed721f8a2c636bc5a051eefd36bf951693ccff2027c6f0664303a3ede114187c7b32bab0247fd32c33688e536d7a6ebf14e033a839bcfc4792e6a922d69c1477364a43e34c358d764bd8757eb9645b64a20d7d21e914b9fcd344eba9163ea5b4b39c70eb03e40609ee4951e68c516e00cbc306ebf03559";

#[test]
fn rs256_openssl_vector_verifies_and_tampering_fails() {
    let key = RsaPublicKey::from_components(&hex(RSA_MODULUS), &[0x01, 0x00, 0x01]).unwrap();
    let signature = hex(RSA_SIG);
    assert!(verify_rs256(&key, &digest(), &signature));

    let mut bad = signature.clone();
    bad[100] ^= 1;
    assert!(!verify_rs256(&key, &digest(), &bad));
    assert!(!verify_rs256(&key, &digest(), &signature[..255]));
    let mut bad_digest = digest();
    bad_digest[31] ^= 1;
    assert!(!verify_rs256(&key, &bad_digest, &signature));

    // Weak or malformed components are rejected at decode.
    assert!(RsaPublicKey::from_components(&hex(RSA_MODULUS)[..128], &[3]).is_none());
    assert!(RsaPublicKey::from_components(&hex(RSA_MODULUS), &[2]).is_none());
    assert!(RsaPublicKey::from_components(&hex(RSA_MODULUS), &[1]).is_none());
}

/// Minimal CBOR encoding for COSE maps in tests.
fn cbor_int(value: i64) -> Vec<u8> {
    if value >= 0 {
        cbor_head(0, value as u64)
    } else {
        cbor_head(1, (-1 - value) as u64)
    }
}

fn cbor_head(major: u8, argument: u64) -> Vec<u8> {
    let major = major << 5;
    if argument < 24 {
        vec![major | argument as u8]
    } else if argument < 256 {
        vec![major | 24, argument as u8]
    } else {
        let mut out = vec![major | 25];
        out.extend_from_slice(&(argument as u16).to_be_bytes());
        out
    }
}

fn cbor_bytes(bytes: &[u8]) -> Vec<u8> {
    let mut out = cbor_head(2, bytes.len() as u64);
    out.extend_from_slice(bytes);
    out
}

pub fn cose_ec2() -> Vec<u8> {
    let mut out = vec![0xa5];
    for (label, value) in [
        (1, cbor_int(2)),
        (3, cbor_int(-7)),
        (-1, cbor_int(1)),
        (-2, cbor_bytes(&hex(EC_X))),
        (-3, cbor_bytes(&hex(EC_Y))),
    ] {
        out.extend(cbor_int(label));
        out.extend(value);
    }
    out
}

pub fn cose_rsa() -> Vec<u8> {
    let mut out = vec![0xa4];
    for (label, value) in [
        (1, cbor_int(3)),
        (3, cbor_int(-257)),
        (-1, cbor_bytes(&hex(RSA_MODULUS))),
        (-2, cbor_bytes(&[0x01, 0x00, 0x01])),
    ] {
        out.extend(cbor_int(label));
        out.extend(value);
    }
    out
}

#[test]
fn cose_keys_decode_and_mismatches_are_rejected() {
    match decode_cose_public_key(&cose_ec2()).unwrap() {
        CosePublicKey::Es256(_) => {}
        other => panic!("expected ES256, got {other:?}"),
    }
    match decode_cose_public_key(&cose_rsa()).unwrap() {
        CosePublicKey::Rs256(key) => assert_eq!(key.modulus_len(), 256),
        other => panic!("expected RS256, got {other:?}"),
    }
    // Trailing bytes, unknown labels, wrong curve.
    let mut trailing = cose_ec2();
    trailing.push(0x00);
    assert!(decode_cose_public_key(&trailing).is_err());
    let mut wrong_curve = cose_ec2();
    // -1 label value 1 -> 2 (P-384) at a known offset: a5 01 02 03 26 20 01
    wrong_curve[6] = 0x02;
    assert!(decode_cose_public_key(&wrong_curve).is_err());
}
