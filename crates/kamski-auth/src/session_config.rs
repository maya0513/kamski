//! Session declaration: configuration, its validation, and the
//! session value types.

use std::sync::Arc;

use kamski_core::DeclarationError;
use kamski_stores::SessionStore;
use serde_json::Value;

use crate::cookie::SameSite;
use crate::origin::OriginCheck;
use crate::util::{Clock, RandomSource};
use crate::version::VersionCheck;

/// Most previous secrets accepted for verification during rotation.
pub const MAX_PREVIOUS_SECRETS: usize = 4;

pub struct SessionConfig {
    pub secret: Vec<u8>,
    pub store: Arc<dyn SessionStore>,
    pub cookie_name: String,
    pub csrf_cookie_name: String,
    pub ttl_seconds: Option<u64>,
    pub secure: bool,
    pub same_site: SameSite,
    /// Retired secrets still accepted for verifying cookies and CSRF
    /// tokens. New cookies are always signed with `secret` only.
    pub previous_secrets: Vec<Vec<u8>>,
    /// Renew the expiry on read once the remaining lifetime enters
    /// the renew window. Requires `ttl_seconds`.
    pub sliding_expiration: bool,
    /// Renew when this many seconds or fewer remain. Defaults to
    /// half of `ttl_seconds`; must be within `0..=ttl_seconds`.
    pub renew_within_seconds: Option<u64>,
    /// Absolute cap on session age from creation, however often it
    /// is renewed. With `ttl_seconds` set it must exceed it.
    pub max_lifetime_seconds: Option<u64>,
    /// Prefix both cookie names with `__Host-` (requires `secure`).
    pub host_prefix: bool,
    /// Version check run on every read; see `VersionCheck`.
    pub version: Option<VersionCheck>,
    /// CSRF origin check; required unless explicitly disabled.
    pub origin_check: OriginCheck,
    /// Expected origin scheme, `"http"` or `"https"`. Defaults to
    /// `"https"` when `secure`, else `"http"`.
    pub origin_scheme: Option<String>,
    /// Epoch-millisecond clock seam; defaults to the system clock.
    pub clock: Option<Clock>,
    /// Randomness seam for session ids; defaults to the OS source.
    pub random: Option<RandomSource>,
}

impl SessionConfig {
    pub fn new(secret: Vec<u8>, store: Arc<dyn SessionStore>) -> Self {
        Self {
            secret,
            store,
            cookie_name: "kamski_session".to_string(),
            csrf_cookie_name: "kamski_csrf".to_string(),
            ttl_seconds: None,
            secure: true,
            same_site: SameSite::Lax,
            previous_secrets: Vec::new(),
            sliding_expiration: false,
            renew_within_seconds: None,
            max_lifetime_seconds: None,
            host_prefix: false,
            version: None,
            origin_check: OriginCheck::Required,
            origin_scheme: None,
            clock: None,
            random: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Session {
    pub id: String,
    pub data: Value,
    /// Epoch milliseconds at which the session expires, if it does.
    pub expires_at_ms: Option<u64>,
    /// Renewal `Set-Cookie` values from a sliding-expiration read,
    /// to attach to the response. Empty when nothing was renewed.
    pub set_cookies: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CreatedSession {
    pub session: Session,
    pub set_cookie: String,
    pub csrf_set_cookie: String,
}

pub(crate) fn check_secret(field: &str, secret: &[u8]) -> Result<(), DeclarationError> {
    if secret.len() < 32 {
        return Err(DeclarationError(format!(
            "session manager {field} is {} bytes; declare a secret of at least 32 \
             bytes, for example from a generated random value kept outside the \
             source tree",
            secret.len()
        )));
    }
    Ok(())
}

pub(crate) fn check_sliding(config: &SessionConfig) -> Result<u64, DeclarationError> {
    if !config.sliding_expiration {
        if config.renew_within_seconds.is_some() {
            return Err(DeclarationError(
                "session manager declares renew_within_seconds without \
                 sliding_expiration; declare sliding_expiration: true to renew \
                 sessions on read, or remove renew_within_seconds"
                    .to_string(),
            ));
        }
        return Ok(0);
    }
    let Some(ttl) = config.ttl_seconds else {
        return Err(DeclarationError(
            "session manager declares sliding_expiration without ttl_seconds; \
             declare a positive ttl_seconds for sliding renewal to extend"
                .to_string(),
        ));
    };
    let renew_within = config.renew_within_seconds.unwrap_or(ttl / 2);
    if renew_within > ttl {
        return Err(DeclarationError(format!(
            "session manager renew_within_seconds {renew_within} exceeds \
             ttl_seconds {ttl}; declare a renew window within 0..=ttl_seconds"
        )));
    }
    Ok(renew_within)
}

pub(crate) fn check_origin_declaration(config: &SessionConfig) -> Result<String, DeclarationError> {
    if config.origin_check == OriginCheck::Disabled && config.origin_scheme.is_some() {
        return Err(DeclarationError(
            "session manager declares origin_scheme while origin_check is \
             Disabled; remove origin_scheme, or keep the origin check Required \
             for the scheme to apply to"
                .to_string(),
        ));
    }
    match &config.origin_scheme {
        Some(scheme) => {
            let scheme = scheme.to_ascii_lowercase();
            if scheme != "http" && scheme != "https" {
                return Err(DeclarationError(format!(
                    "session manager origin_scheme {scheme:?} is not \"http\" or \
                     \"https\"; declare the scheme browsers use to reach the site"
                )));
            }
            Ok(scheme)
        }
        None => Ok(if config.secure { "https" } else { "http" }.to_string()),
    }
}
