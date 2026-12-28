//! Shared seams: injectable clock and randomness, HMAC signing, and
//! constant-time comparison.

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, Mac};
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

/// Epoch milliseconds. Injected so session expiry, sliding renewal,
/// and the absolute cap are testable without sleeping; the default
/// is the system clock.
pub type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

/// Fills a buffer with random bytes. Injected so session ids and
/// password salts are testable; the default is the operating
/// system's random source.
pub type RandomSource = Arc<dyn Fn(&mut [u8]) + Send + Sync>;

pub(crate) fn system_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn fill_random(source: &Option<RandomSource>, bytes: &mut [u8]) {
    match source {
        Some(source) => source(bytes),
        None => {
            getrandom::fill(bytes).expect("the operating system random source must be available")
        }
    }
}

/// HMAC-SHA256 over `purpose:session_id`, base64url without padding.
/// The purpose separates session-cookie signatures from CSRF tokens
/// so one can never be presented as the other.
pub(crate) fn sign(secret: &[u8], purpose: &str, session_id: &str) -> String {
    let mut mac = HmacSha256::new_from_slice(secret).expect("HMAC accepts a key of any length");
    mac.update(format!("{purpose}:{session_id}").as_bytes());
    URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
}

pub(crate) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Whole seconds covering `ms`, at least 1 when `ms` is positive.
/// Cookie Max-Age and the store's second-granular TTL both round up
/// so a still-live session is never cut short by rounding.
pub(crate) fn ceil_seconds(ms: u64) -> u64 {
    ms.div_ceil(1000)
}
