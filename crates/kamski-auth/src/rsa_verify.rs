//! RS256 verification: RSASSA-PKCS1-v1_5 with SHA-256, verify-only.
//!
//! Every input — modulus, exponent, signature, digest — is public,
//! so no secret is handled and no constant-time discipline is
//! needed; the encoded-message comparison is still done without
//! early exit. Hand-rolled for the same supply-chain reason as
//! `p256`, and pinned by OpenSSL-generated vectors in the tests.
//! Private-key operations must not be added here.

/// Little-endian limbs, trimmed of leading zero limbs.
type Big = Vec<u64>;

fn from_bytes_be(bytes: &[u8]) -> Big {
    let mut limbs = vec![0u64; bytes.len().div_ceil(8)];
    for (index, byte) in bytes.iter().rev().enumerate() {
        limbs[index / 8] |= u64::from(*byte) << (8 * (index % 8));
    }
    trim(&mut limbs);
    limbs
}

fn trim(limbs: &mut Big) {
    while limbs.last() == Some(&0) {
        limbs.pop();
    }
}

fn cmp(a: &[u64], b: &[u64]) -> core::cmp::Ordering {
    if a.len() != b.len() {
        return a.len().cmp(&b.len());
    }
    for i in (0..a.len()).rev() {
        match a[i].cmp(&b[i]) {
            core::cmp::Ordering::Equal => continue,
            other => return other,
        }
    }
    core::cmp::Ordering::Equal
}

/// a -= b; requires a >= b.
fn sub_assign(a: &mut Big, b: &[u64]) {
    let mut borrow = false;
    for (i, limb) in a.iter_mut().enumerate() {
        let subtrahend = b.get(i).copied().unwrap_or(0);
        let (diff, b1) = limb.overflowing_sub(subtrahend);
        let (diff, b2) = diff.overflowing_sub(u64::from(borrow));
        *limb = diff;
        borrow = b1 || b2;
    }
    trim(a);
}

/// a = (a * 2 + bit) mod modulus, for a < modulus.
fn double_add_bit_mod(a: &mut Big, bit: u64, modulus: &[u64]) {
    let mut carry = bit;
    for limb in a.iter_mut() {
        let next = *limb >> 63;
        *limb = (*limb << 1) | carry;
        carry = next;
    }
    if carry == 1 {
        a.push(1);
    }
    if cmp(a, modulus) != core::cmp::Ordering::Less {
        sub_assign(a, modulus);
    }
}

fn bit(value: &[u64], index: usize) -> u64 {
    value
        .get(index / 64)
        .map(|limb| (limb >> (index % 64)) & 1)
        .unwrap_or(0)
}

fn bit_len(value: &[u64]) -> usize {
    match value.last() {
        None => 0,
        Some(top) => (value.len() - 1) * 64 + (64 - top.leading_zeros() as usize),
    }
}

/// a * b mod modulus by double-and-add over the bits of b.
fn mul_mod(a: &[u64], b: &[u64], modulus: &[u64]) -> Big {
    let mut result: Big = Vec::new();
    // Reduce a first so the doubling invariant (value < modulus)
    // holds from the start.
    let mut doubled: Big = Vec::new();
    for index in (0..bit_len(a)).rev() {
        double_add_bit_mod(&mut doubled, bit(a, index), modulus);
    }
    for index in 0..bit_len(b) {
        if bit(b, index) == 1 {
            // result += doubled, mod modulus (both < modulus).
            if result.len() < doubled.len() {
                result.resize(doubled.len(), 0);
            }
            let mut carry = false;
            for (i, limb) in result.iter_mut().enumerate() {
                let addend = doubled.get(i).copied().unwrap_or(0);
                let (sum, c1) = limb.overflowing_add(addend);
                let (sum, c2) = sum.overflowing_add(u64::from(carry));
                *limb = sum;
                carry = c1 || c2;
            }
            if carry {
                result.push(1);
            }
            trim(&mut result);
            if cmp(&result, modulus) != core::cmp::Ordering::Less {
                sub_assign(&mut result, modulus);
            }
        }
        double_add_bit_mod(&mut doubled, 0, modulus);
    }
    result
}

fn pow_mod(base: &[u64], exponent: &[u64], modulus: &[u64]) -> Big {
    let mut result: Big = vec![1];
    for index in (0..bit_len(exponent)).rev() {
        result = mul_mod(&result, &result, modulus);
        if bit(exponent, index) == 1 {
            result = mul_mod(&result, base, modulus);
        }
    }
    result
}

fn to_bytes_be(value: &[u64], len: usize) -> Vec<u8> {
    let mut out = vec![0u8; len];
    for index in 0..len {
        out[len - 1 - index] = (value
            .get(index / 8)
            .map(|limb| limb >> (8 * (index % 8)))
            .unwrap_or(0)
            & 0xff) as u8;
    }
    out
}

/// The DigestInfo prefix for SHA-256 (RFC 8017).
const SHA256_DIGEST_INFO_PREFIX: [u8; 19] = [
    0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05,
    0x00, 0x04, 0x20,
];

/// An RSA public key as COSE carries it: modulus and exponent byte
/// strings. Validated at decode: 2048–4096-bit odd modulus, odd
/// exponent of at least 3 in at most 8 bytes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RsaPublicKey {
    modulus: Vec<u8>,
    exponent: Vec<u8>,
}

impl RsaPublicKey {
    pub fn from_components(modulus: &[u8], exponent: &[u8]) -> Option<RsaPublicKey> {
        let modulus = strip_leading_zeros(modulus);
        let exponent = strip_leading_zeros(exponent);
        let modulus_bits = bit_len(&from_bytes_be(modulus));
        if !(2048..=4096).contains(&modulus_bits) || modulus.last().is_none_or(|byte| byte % 2 == 0)
        {
            return None;
        }
        if exponent.is_empty()
            || exponent.len() > 8
            || exponent.last().is_none_or(|byte| byte % 2 == 0)
            || (exponent.len() == 1 && exponent[0] < 3)
        {
            return None;
        }
        Some(RsaPublicKey {
            modulus: modulus.to_vec(),
            exponent: exponent.to_vec(),
        })
    }

    pub fn modulus_len(&self) -> usize {
        self.modulus.len()
    }
}

fn strip_leading_zeros(bytes: &[u8]) -> &[u8] {
    let mut start = 0;
    while start < bytes.len() && bytes[start] == 0 {
        start += 1;
    }
    &bytes[start..]
}

/// Verify an RS256 signature over a SHA-256 digest. The signature
/// must be exactly the modulus length and below the modulus; the
/// recovered encoded message must match the expected PKCS#1 v1.5
/// encoding byte for byte (no lax parsing of the padding).
pub fn verify_rs256(key: &RsaPublicKey, digest: &[u8; 32], signature: &[u8]) -> bool {
    if signature.len() != key.modulus.len() {
        return false;
    }
    let modulus = from_bytes_be(&key.modulus);
    let signature_value = from_bytes_be(signature);
    if cmp(&signature_value, &modulus) != core::cmp::Ordering::Less {
        return false;
    }
    let exponent = from_bytes_be(&key.exponent);
    let recovered = to_bytes_be(
        &pow_mod(&signature_value, &exponent, &modulus),
        key.modulus.len(),
    );
    // EM = 0x00 || 0x01 || PS (0xff...) || 0x00 || DigestInfo || H
    let digest_info_len = SHA256_DIGEST_INFO_PREFIX.len() + 32;
    if key.modulus.len() < digest_info_len + 11 {
        return false;
    }
    let mut expected = vec![0xffu8; key.modulus.len()];
    expected[0] = 0x00;
    expected[1] = 0x01;
    let separator = key.modulus.len() - digest_info_len - 1;
    expected[separator] = 0x00;
    expected[separator + 1..separator + 1 + SHA256_DIGEST_INFO_PREFIX.len()]
        .copy_from_slice(&SHA256_DIGEST_INFO_PREFIX);
    expected[key.modulus.len() - 32..].copy_from_slice(digest);
    crate::util::constant_time_eq(&recovered, &expected)
}
