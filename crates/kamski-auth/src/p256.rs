//! P-256 ECDSA verification (ES256), verify-only.
//!
//! Every input — public key, signature, message hash — is public,
//! so this code handles no secret and needs no constant-time
//! discipline; it exists so passkey verification adds no new
//! dependency to the supply chain (the same reasoning that keeps
//! PBKDF2 on the existing `hmac`/`sha2`). Correctness is pinned by
//! OpenSSL-generated vectors in the tests. Signing is not
//! implemented and must not be added here without revisiting the
//! timing requirements.

/// Field prime p = 2^256 - 2^224 + 2^192 + 2^96 - 1, little-endian.
const P: [u64; 4] = [
    0xffff_ffff_ffff_ffff,
    0x0000_0000_ffff_ffff,
    0x0000_0000_0000_0000,
    0xffff_ffff_0000_0001,
];
/// Curve order n, little-endian.
const N: [u64; 4] = [
    0xf3b9_cac2_fc63_2551,
    0xbce6_faad_a717_9e84,
    0xffff_ffff_ffff_ffff,
    0xffff_ffff_0000_0000,
];
/// Curve coefficient b, little-endian.
const B: [u64; 4] = [
    0x3bce_3c3e_27d2_604b,
    0x651d_06b0_cc53_b0f6,
    0xb3eb_bd55_7698_86bc,
    0x5ac6_35d8_aa3a_93e7,
];
/// Generator x, little-endian.
const GX: [u64; 4] = [
    0xf4a1_3945_d898_c296,
    0x7703_7d81_2deb_33a0,
    0xf8bc_e6e5_63a4_40f2,
    0x6b17_d1f2_e12c_4247,
];
/// Generator y, little-endian.
const GY: [u64; 4] = [
    0xcbb6_4068_37bf_51f5,
    0x2bce_3357_6b31_5ece,
    0x8ee7_eb4a_7c0f_9e16,
    0x4fe3_42e2_fe1a_7f9b,
];

type Fe = [u64; 4];

fn cmp(a: &Fe, b: &Fe) -> core::cmp::Ordering {
    for i in (0..4).rev() {
        match a[i].cmp(&b[i]) {
            core::cmp::Ordering::Equal => continue,
            other => return other,
        }
    }
    core::cmp::Ordering::Equal
}

fn is_zero(a: &Fe) -> bool {
    a.iter().all(|limb| *limb == 0)
}

/// a + b, no modular reduction; answers the carry out.
fn add_raw(a: &Fe, b: &Fe) -> (Fe, bool) {
    let mut out = [0u64; 4];
    let mut carry = false;
    for i in 0..4 {
        let (sum, c1) = a[i].overflowing_add(b[i]);
        let (sum, c2) = sum.overflowing_add(u64::from(carry));
        out[i] = sum;
        carry = c1 || c2;
    }
    (out, carry)
}

/// a - b; requires a >= b.
fn sub_raw(a: &Fe, b: &Fe) -> Fe {
    let mut out = [0u64; 4];
    let mut borrow = false;
    for i in 0..4 {
        let (diff, b1) = a[i].overflowing_sub(b[i]);
        let (diff, b2) = diff.overflowing_sub(u64::from(borrow));
        out[i] = diff;
        borrow = b1 || b2;
    }
    out
}

fn add_mod(a: &Fe, b: &Fe, modulus: &Fe) -> Fe {
    let (sum, carry) = add_raw(a, b);
    if carry || cmp(&sum, modulus) != core::cmp::Ordering::Less {
        sub_raw(&sum, modulus)
    } else {
        sum
    }
}

fn sub_mod(a: &Fe, b: &Fe, modulus: &Fe) -> Fe {
    if cmp(a, b) == core::cmp::Ordering::Less {
        let (sum, _) = add_raw(a, modulus);
        sub_raw(&sum, b)
    } else {
        sub_raw(a, b)
    }
}

/// a * b mod modulus via the 512-bit product and shift-subtract
/// reduction. Inputs are public; the loop shape is fixed anyway.
fn mul_mod(a: &Fe, b: &Fe, modulus: &Fe) -> Fe {
    let mut product = [0u64; 8];
    for i in 0..4 {
        let mut carry: u128 = 0;
        for j in 0..4 {
            let acc = u128::from(a[i]) * u128::from(b[j]) + u128::from(product[i + j]) + carry;
            product[i + j] = acc as u64;
            carry = acc >> 64;
        }
        product[i + 4] = carry as u64;
    }
    // Remainder stays below 2*modulus, so five limbs hold it.
    let mut rem = [0u64; 5];
    let wide_modulus = [modulus[0], modulus[1], modulus[2], modulus[3], 0];
    for bit in (0..512).rev() {
        let mut carry = (product[bit / 64] >> (bit % 64)) & 1;
        for limb in rem.iter_mut() {
            let next = *limb >> 63;
            *limb = (*limb << 1) | carry;
            carry = next;
        }
        let ge = {
            let mut ge = true;
            for i in (0..5).rev() {
                match rem[i].cmp(&wide_modulus[i]) {
                    core::cmp::Ordering::Greater => break,
                    core::cmp::Ordering::Less => {
                        ge = false;
                        break;
                    }
                    core::cmp::Ordering::Equal => continue,
                }
            }
            ge
        };
        if ge {
            let mut borrow = false;
            for i in 0..5 {
                let (diff, b1) = rem[i].overflowing_sub(wide_modulus[i]);
                let (diff, b2) = diff.overflowing_sub(u64::from(borrow));
                rem[i] = diff;
                borrow = b1 || b2;
            }
        }
    }
    [rem[0], rem[1], rem[2], rem[3]]
}

fn pow_mod(base: &Fe, exponent: &Fe, modulus: &Fe) -> Fe {
    let mut result: Fe = [1, 0, 0, 0];
    for bit in (0..256).rev() {
        result = mul_mod(&result, &result, modulus);
        if (exponent[bit / 64] >> (bit % 64)) & 1 == 1 {
            result = mul_mod(&result, base, modulus);
        }
    }
    result
}

/// Inverse modulo a prime modulus (Fermat). Zero has no inverse;
/// callers check.
fn inv_mod(a: &Fe, modulus: &Fe) -> Fe {
    let exponent = sub_raw(modulus, &[2, 0, 0, 0]);
    pow_mod(a, &exponent, modulus)
}

fn from_bytes_be(bytes: &[u8; 32]) -> Fe {
    let mut out = [0u64; 4];
    for i in 0..4 {
        out[3 - i] = u64::from_be_bytes(bytes[i * 8..i * 8 + 8].try_into().expect("eight bytes"));
    }
    out
}

/// A public key point, validated on the curve.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct P256Point {
    x: Fe,
    y: Fe,
}

impl P256Point {
    /// Decode uncompressed coordinates; `None` when a coordinate is
    /// out of field or the point is not on the curve (including
    /// the point at infinity, which has no affine form).
    pub fn from_coordinates(x: &[u8; 32], y: &[u8; 32]) -> Option<P256Point> {
        let point = P256Point {
            x: from_bytes_be(x),
            y: from_bytes_be(y),
        };
        if cmp(&point.x, &P) != core::cmp::Ordering::Less
            || cmp(&point.y, &P) != core::cmp::Ordering::Less
        {
            return None;
        }
        // y^2 == x^3 - 3x + b (mod p)
        let lhs = mul_mod(&point.y, &point.y, &P);
        let x2 = mul_mod(&point.x, &point.x, &P);
        let x3 = mul_mod(&x2, &point.x, &P);
        let three_x = add_mod(&add_mod(&point.x, &point.x, &P), &point.x, &P);
        let rhs = add_mod(&sub_mod(&x3, &three_x, &P), &B, &P);
        (lhs == rhs).then_some(point)
    }
}

/// Jacobian point; Z = 0 is infinity.
#[derive(Clone, Copy)]
struct Jacobian {
    x: Fe,
    y: Fe,
    z: Fe,
}

const INFINITY: Jacobian = Jacobian {
    x: [0; 4],
    y: [1, 0, 0, 0],
    z: [0; 4],
};

fn double(point: &Jacobian) -> Jacobian {
    if is_zero(&point.z) || is_zero(&point.y) {
        return INFINITY;
    }
    // a = -3 doubling formulas (delta = Z^2, gamma = Y^2,
    // beta = X*gamma, alpha = 3*(X-delta)*(X+delta)).
    let two = |value: &Fe| add_mod(value, value, &P);
    let delta = mul_mod(&point.z, &point.z, &P);
    let gamma = mul_mod(&point.y, &point.y, &P);
    let beta = mul_mod(&point.x, &gamma, &P);
    let alpha = {
        let t = mul_mod(
            &sub_mod(&point.x, &delta, &P),
            &add_mod(&point.x, &delta, &P),
            &P,
        );
        add_mod(&two(&t), &t, &P)
    };
    // X = alpha^2 - 8*beta
    let x = sub_mod(&mul_mod(&alpha, &alpha, &P), &two(&two(&two(&beta))), &P);
    // Z = (Y+Z)^2 - gamma - delta
    let y_plus_z = add_mod(&point.y, &point.z, &P);
    let z = sub_mod(
        &sub_mod(&mul_mod(&y_plus_z, &y_plus_z, &P), &gamma, &P),
        &delta,
        &P,
    );
    // Y = alpha*(4*beta - X) - 8*gamma^2
    let gamma2 = mul_mod(&gamma, &gamma, &P);
    let y = sub_mod(
        &mul_mod(&alpha, &sub_mod(&two(&two(&beta)), &x, &P), &P),
        &two(&two(&two(&gamma2))),
        &P,
    );
    Jacobian { x, y, z }
}

fn add(a: &Jacobian, b: &Jacobian) -> Jacobian {
    if is_zero(&a.z) {
        return *b;
    }
    if is_zero(&b.z) {
        return *a;
    }
    let z1z1 = mul_mod(&a.z, &a.z, &P);
    let z2z2 = mul_mod(&b.z, &b.z, &P);
    let u1 = mul_mod(&a.x, &z2z2, &P);
    let u2 = mul_mod(&b.x, &z1z1, &P);
    let s1 = mul_mod(&mul_mod(&a.y, &b.z, &P), &z2z2, &P);
    let s2 = mul_mod(&mul_mod(&b.y, &a.z, &P), &z1z1, &P);
    if u1 == u2 {
        if s1 != s2 {
            return INFINITY;
        }
        return double(a);
    }
    let h = sub_mod(&u2, &u1, &P);
    let two_h = add_mod(&h, &h, &P);
    let i = mul_mod(&two_h, &two_h, &P);
    let j = mul_mod(&h, &i, &P);
    let r = {
        let diff = sub_mod(&s2, &s1, &P);
        add_mod(&diff, &diff, &P)
    };
    let v = mul_mod(&u1, &i, &P);
    let x = sub_mod(
        &sub_mod(&mul_mod(&r, &r, &P), &j, &P),
        &add_mod(&v, &v, &P),
        &P,
    );
    let y = sub_mod(
        &mul_mod(&r, &sub_mod(&v, &x, &P), &P),
        &add_mod(&mul_mod(&s1, &j, &P), &mul_mod(&s1, &j, &P), &P),
        &P,
    );
    let z = mul_mod(
        &sub_mod(
            &sub_mod(
                &mul_mod(&add_mod(&a.z, &b.z, &P), &add_mod(&a.z, &b.z, &P), &P),
                &z1z1,
                &P,
            ),
            &z2z2,
            &P,
        ),
        &h,
        &P,
    );
    Jacobian { x, y, z }
}

fn scalar_mul(point: &P256Point, scalar: &Fe) -> Jacobian {
    let base = Jacobian {
        x: point.x,
        y: point.y,
        z: [1, 0, 0, 0],
    };
    let mut result = INFINITY;
    for bit in (0..256).rev() {
        result = double(&result);
        if (scalar[bit / 64] >> (bit % 64)) & 1 == 1 {
            result = add(&result, &base);
        }
    }
    result
}

/// Verify an ECDSA signature `(r, s)` over a SHA-256 digest.
/// `r` and `s` are the raw 32-byte big-endian integers; the DER
/// shape is checked by the caller.
pub fn verify_es256(public_key: &P256Point, digest: &[u8; 32], r: &[u8; 32], s: &[u8; 32]) -> bool {
    let r = from_bytes_be(r);
    let s = from_bytes_be(s);
    let in_range = |value: &Fe| !is_zero(value) && cmp(value, &N) == core::cmp::Ordering::Less;
    if !in_range(&r) || !in_range(&s) {
        return false;
    }
    // e is the digest as an integer, reduced mod n.
    let e = {
        let raw = from_bytes_be(digest);
        if cmp(&raw, &N) == core::cmp::Ordering::Less {
            raw
        } else {
            sub_raw(&raw, &N)
        }
    };
    let w = inv_mod(&s, &N);
    let u1 = mul_mod(&e, &w, &N);
    let u2 = mul_mod(&r, &w, &N);
    let generator = P256Point { x: GX, y: GY };
    let point = add(&scalar_mul(&generator, &u1), &scalar_mul(public_key, &u2));
    if is_zero(&point.z) {
        return false;
    }
    let z_inv = inv_mod(&point.z, &P);
    let z_inv2 = mul_mod(&z_inv, &z_inv, &P);
    let x = mul_mod(&point.x, &z_inv2, &P);
    let x_reduced = if cmp(&x, &N) == core::cmp::Ordering::Less {
        x
    } else {
        sub_raw(&x, &N)
    };
    x_reduced == r
}
