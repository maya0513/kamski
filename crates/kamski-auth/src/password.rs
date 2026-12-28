//! Password hashing: PBKDF2-HMAC-SHA256 with a self-describing
//! stored form, `pbkdf2-sha256$<iterations>$<salt>$<hash>`.
//!
//! Verification reads its parameters from the stored value, so old
//! values keep verifying after the declaration is strengthened;
//! `needs_rehash` reports stored values weaker than the declaration
//! so a successful login can rewrite them. Malformed stored values
//! verify as `false`, never as an error, and still cost a dummy
//! computation so timing does not distinguish them.
//!
//! The PBKDF2 loop runs on the `hmac`/`sha2` crates already used
//! for session signing rather than adding a `pbkdf2` dependency;
//! it is pinned by the RFC 7914 test vectors.

use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE, URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use kamski_core::DeclarationError;
use sha2::Sha256;

use crate::util::{RandomSource, constant_time_eq, fill_random};

type HmacSha256 = Hmac<Sha256>;

/// Iterations for new hashes when none are declared (OWASP's
/// PBKDF2-HMAC-SHA256 recommendation).
pub const DEFAULT_ITERATIONS: u32 = 600_000;
/// Largest iteration count a declaration or stored value may name.
/// Stored values above it are treated as malformed, so a corrupt or
/// hostile row cannot make verification run unboundedly.
pub const MAX_ITERATIONS: u32 = 10_000_000;

pub struct PasswordHasherConfig {
    pub iterations: u32,
    pub salt_bytes: usize,
    pub hash_bytes: usize,
    /// Randomness seam for salts; defaults to the OS source.
    pub random: Option<RandomSource>,
}

impl Default for PasswordHasherConfig {
    fn default() -> Self {
        PasswordHasherConfig {
            iterations: DEFAULT_ITERATIONS,
            salt_bytes: 16,
            hash_bytes: 32,
            random: None,
        }
    }
}

pub struct PasswordHasher {
    iterations: u32,
    salt_bytes: usize,
    hash_bytes: usize,
    random: Option<RandomSource>,
}

/// A parsed stored value. Salt and hash are the decoded bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedPasswordHash {
    pub iterations: u32,
    pub salt: Vec<u8>,
    pub hash: Vec<u8>,
}

impl PasswordHasher {
    pub fn new(config: PasswordHasherConfig) -> Result<PasswordHasher, DeclarationError> {
        if config.iterations == 0 || config.iterations > MAX_ITERATIONS {
            return Err(DeclarationError(format!(
                "password hasher iterations {} is outside 1..={MAX_ITERATIONS}; \
                 declare an iteration count in that range (the default is \
                 {DEFAULT_ITERATIONS})",
                config.iterations
            )));
        }
        if !(16..=64).contains(&config.salt_bytes) {
            return Err(DeclarationError(format!(
                "password hasher salt_bytes {} is outside 16..=64; declare a \
                 salt of at least 16 bytes so salts do not repeat across users",
                config.salt_bytes
            )));
        }
        if !(32..=64).contains(&config.hash_bytes) {
            return Err(DeclarationError(format!(
                "password hasher hash_bytes {} is outside 32..=64; declare at \
                 least the 32-byte SHA-256 output size",
                config.hash_bytes
            )));
        }
        Ok(PasswordHasher {
            iterations: config.iterations,
            salt_bytes: config.salt_bytes,
            hash_bytes: config.hash_bytes,
            random: config.random,
        })
    }

    /// A hasher with the default declaration.
    pub fn with_defaults() -> PasswordHasher {
        PasswordHasher::new(PasswordHasherConfig::default())
            .expect("the default declaration is valid")
    }

    pub fn iterations(&self) -> u32 {
        self.iterations
    }

    /// Hash with a fresh random salt, in stored form.
    pub fn hash(&self, password: &str) -> String {
        let mut salt = vec![0u8; self.salt_bytes];
        fill_random(&self.random, &mut salt);
        self.hash_with_salt(password, &salt)
    }

    /// Hash with a caller-supplied salt, in stored form. For tests
    /// and vectors; production hashing uses `hash`.
    pub fn hash_with_salt(&self, password: &str, salt: &[u8]) -> String {
        let derived = pbkdf2_sha256(password.as_bytes(), salt, self.iterations, self.hash_bytes);
        format!(
            "pbkdf2-sha256${}${}${}",
            self.iterations,
            URL_SAFE_NO_PAD.encode(salt),
            URL_SAFE_NO_PAD.encode(derived)
        )
    }

    /// Verify against a stored value, using the stored parameters.
    /// Any malformed stored value is `false`.
    pub fn verify(&self, password: &str, stored: &str) -> bool {
        let Some(parsed) = parse_password_hash(stored) else {
            self.dummy_work(password);
            return false;
        };
        let derived = pbkdf2_sha256(
            password.as_bytes(),
            &parsed.salt,
            parsed.iterations,
            parsed.hash.len(),
        );
        constant_time_eq(&derived, &parsed.hash)
    }

    /// Spend the declared hashing cost and return `false`. Login
    /// uses this for unknown accounts so failure timing does not
    /// reveal whether the account exists.
    pub fn verify_dummy(&self, password: &str) -> bool {
        self.dummy_work(password);
        false
    }

    /// Whether a stored value is weaker than this declaration (or
    /// not a stored value at all) and should be rewritten at the
    /// next successful login. Stronger stored values are kept.
    pub fn needs_rehash(&self, stored: &str) -> bool {
        match parse_password_hash(stored) {
            Some(parsed) => {
                parsed.iterations < self.iterations
                    || parsed.salt.len() < self.salt_bytes
                    || parsed.hash.len() < self.hash_bytes
            }
            None => true,
        }
    }

    fn dummy_work(&self, password: &str) {
        let salt = vec![0u8; self.salt_bytes];
        let derived = pbkdf2_sha256(password.as_bytes(), &salt, self.iterations, self.hash_bytes);
        let zero = vec![0u8; self.hash_bytes];
        std::hint::black_box(constant_time_eq(&derived, &zero));
    }
}

/// Parse a stored value. Salt and hash may be base64url or standard
/// base64, padded or not; writing always uses base64url unpadded.
/// Ranges are the acceptance window for stored values, wider than
/// the declaration window so older weaker values still verify.
pub fn parse_password_hash(stored: &str) -> Option<ParsedPasswordHash> {
    let mut parts = stored.split('$');
    let algorithm = parts.next()?;
    let iterations = parts.next()?;
    let salt = parts.next()?;
    let hash = parts.next()?;
    if parts.next().is_some() || algorithm != "pbkdf2-sha256" {
        return None;
    }
    if iterations.is_empty() || !iterations.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let iterations: u32 = iterations.parse().ok()?;
    if iterations == 0 || iterations > MAX_ITERATIONS {
        return None;
    }
    let salt = decode_base64(salt)?;
    let hash = decode_base64(hash)?;
    if !(4..=128).contains(&salt.len()) || !(16..=64).contains(&hash.len()) {
        return None;
    }
    Some(ParsedPasswordHash {
        iterations,
        salt,
        hash,
    })
}

fn decode_base64(text: &str) -> Option<Vec<u8>> {
    if text.is_empty() {
        return None;
    }
    URL_SAFE_NO_PAD
        .decode(text)
        .or_else(|_| URL_SAFE.decode(text))
        .or_else(|_| STANDARD.decode(text))
        .ok()
}

fn pbkdf2_sha256(password: &[u8], salt: &[u8], iterations: u32, out_len: usize) -> Vec<u8> {
    let mut derived = Vec::with_capacity(out_len);
    let mut block_index = 1u32;
    while derived.len() < out_len {
        let mut mac =
            HmacSha256::new_from_slice(password).expect("HMAC accepts a key of any length");
        mac.update(salt);
        mac.update(&block_index.to_be_bytes());
        let mut u = mac.finalize().into_bytes();
        let mut block = u;
        for _ in 1..iterations {
            let mut mac =
                HmacSha256::new_from_slice(password).expect("HMAC accepts a key of any length");
            mac.update(&u);
            u = mac.finalize().into_bytes();
            for (acc, byte) in block.iter_mut().zip(u.iter()) {
                *acc ^= byte;
            }
        }
        derived.extend_from_slice(&block);
        block_index += 1;
    }
    derived.truncate(out_len);
    derived
}
