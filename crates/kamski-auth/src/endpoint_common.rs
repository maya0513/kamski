//! Shared pieces for the auth endpoint builders: the rate-limit
//! declaration slot, password policy, input/output schemas, and
//! small encodings. Endpoint builders assemble `kamski-backend`
//! endpoints whose requirements declare capabilities, so wiring is
//! checked at declaration time.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use kamski_backend::HandlerResult;
use kamski_core::{DeclarationError, Schema};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::util::{RandomSource, fill_random};

/// A rate-limit declaration for an auth endpoint (spec A-14..A-16,
/// A-19, A-20: these endpoints require rate limiting).
///
/// The backend rate-limit gate is not wired yet, so this is the
/// declaration slot only: naming a limit today is a declaration
/// error rather than a silently inert declaration, and the slot is
/// where the gate attaches when it lands. The description names the
/// intended key and budget so the declaration reads as the policy
/// it will enforce (for example `"email requests 3/900s"`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RateLimitDeclaration {
    pub description: String,
}

impl RateLimitDeclaration {
    pub fn new(description: impl Into<String>) -> RateLimitDeclaration {
        RateLimitDeclaration {
            description: description.into(),
        }
    }
}

/// Reject a rate-limit declaration until the backend gate exists:
/// an accepted-but-unenforced limit would be worse than none.
pub(crate) fn check_rate_limit_slot(
    endpoint: &str,
    slot: &Option<RateLimitDeclaration>,
) -> Result<(), DeclarationError> {
    match slot {
        None => Ok(()),
        Some(limit) => Err(DeclarationError(format!(
            "{endpoint} declares rate limit {:?}, but the backend rate-limit \
             gate is not wired yet, so the limit would not be enforced; remove \
             the declaration for now — it becomes required, and enforced, \
             when the gate lands",
            limit.description
        ))),
    }
}

/// The app-declared password policy (A-15/A-16). Enforced in the
/// endpoint input schema, so a rejected password never reaches the
/// handler and does not consume a reset token.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PasswordPolicy {
    pub min_length: usize,
    pub max_length: usize,
}

impl PasswordPolicy {
    pub fn new(min_length: usize, max_length: usize) -> Result<PasswordPolicy, DeclarationError> {
        if min_length == 0 || min_length > max_length {
            return Err(DeclarationError(format!(
                "password policy declares min_length {min_length} and \
                 max_length {max_length}; declare 1 <= min_length <= \
                 max_length so the policy accepts some password"
            )));
        }
        if max_length > 1024 {
            return Err(DeclarationError(format!(
                "password policy max_length {max_length} exceeds 1024; declare \
                 a bound within 1024 so hashing cost stays bounded"
            )));
        }
        Ok(PasswordPolicy {
            min_length,
            max_length,
        })
    }

    pub(crate) fn schema(&self) -> Schema {
        Schema::String {
            min_length: Some(self.min_length),
            max_length: Some(self.max_length),
            pattern: None,
        }
    }
}

impl Default for PasswordPolicy {
    fn default() -> Self {
        PasswordPolicy {
            min_length: 8,
            max_length: 128,
        }
    }
}

pub(crate) fn string_schema(min: Option<usize>, max: Option<usize>) -> Schema {
    Schema::String {
        min_length: min,
        max_length: max,
        pattern: None,
    }
}

pub(crate) fn object_schema(fields: Vec<(&str, Schema)>) -> Schema {
    Schema::Object(
        fields
            .into_iter()
            .map(|(name, schema)| (name.to_string(), schema))
            .collect(),
    )
}

/// `{ ok: true }`, the uniform success body.
pub(crate) fn ok_schema() -> Schema {
    object_schema(vec![("ok", Schema::Boolean)])
}

/// `{ ok: true, epoch: <number> }` after a reset/change.
pub(crate) fn ok_epoch_schema() -> Schema {
    object_schema(vec![
        ("ok", Schema::Boolean),
        (
            "epoch",
            Schema::Number {
                int: true,
                min: None,
                max: None,
            },
        ),
    ])
}

/// `{ error: <code> }` for a declared error status.
pub(crate) fn error_schema() -> Schema {
    object_schema(vec![("error", string_schema(None, None))])
}

pub(crate) fn ok_result() -> HandlerResult {
    HandlerResult::value(json!({ "ok": true }))
}

pub(crate) fn error_result(status: u16, code: &str) -> HandlerResult {
    HandlerResult::error(status, json!({ "error": code }))
}

/// A store or callback failure is a 500, never a uniform client
/// error: disguising it would hide an outage behind "invalid".
pub(crate) fn internal_error() -> HandlerResult {
    error_result(500, "internal_error")
}

pub(crate) fn body_str<'a>(body: &'a Value, field: &str) -> Option<&'a str> {
    body.get(field).and_then(Value::as_str)
}

pub(crate) fn random_bytes(source: &Option<RandomSource>, len: usize) -> Vec<u8> {
    let mut bytes = vec![0u8; len];
    fill_random(source, &mut bytes);
    bytes
}

pub(crate) fn b64url_encode(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Decode base64url, padded or not. Anything else is `None`.
pub(crate) fn b64url_decode(text: &str) -> Option<Vec<u8>> {
    if text.is_empty() || text.len() > 1024 * 1024 {
        return None;
    }
    URL_SAFE_NO_PAD
        .decode(text)
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(text))
        .ok()
}

/// SHA-256 of `bytes`, lowercase hex: how reset tokens and OAuth
/// state are keyed in stores, so a store leak yields no live token.
pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(64);
    for byte in digest {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

/// Percent-encode for a query value (RFC 3986 unreserved kept).
pub(crate) fn percent_encode(text: &str) -> String {
    let mut encoded = String::new();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

/// One cookie's value from a `Cookie` header value. A duplicated
/// name is ambiguous and answers `None` (fail closed).
pub(crate) fn cookie_value(header: &str, name: &str) -> Option<String> {
    let mut found: Option<String> = None;
    for pair in header.split(';') {
        let pair = pair.trim();
        let Some((key, value)) = pair.split_once('=') else {
            continue;
        };
        if key.trim() == name {
            if found.is_some() {
                return None;
            }
            found = Some(value.trim().to_string());
        }
    }
    found
}

/// Validate an endpoint path declaration: a site-relative absolute
/// path without query, fragment, or parameters (auth endpoints are
/// fixed paths; parameters would make cookie paths and links
/// ambiguous).
pub(crate) fn check_endpoint_path(endpoint: &str, path: &str) -> Result<(), DeclarationError> {
    let valid = path.starts_with('/')
        && !path.starts_with("//")
        && !path.contains(['?', '#', '[', ']', '\\'])
        && !path.chars().any(char::is_control);
    if valid {
        return Ok(());
    }
    Err(DeclarationError(format!(
        "{endpoint} path {path:?} is not a fixed absolute path; declare a \
         path such as \"/api/password-reset\" without parameters, query, or \
         fragment"
    )))
}
