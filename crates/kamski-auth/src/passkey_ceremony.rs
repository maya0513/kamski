//! Passkey ceremony policy and app callbacks (spec A-20). The
//! framework issues one-time challenges through the auth state
//! store, verifies `none` attestation and ES256/RS256 assertions,
//! and fails closed on every mismatch; credential storage and the
//! account model stay with the app.

use std::sync::Arc;

use kamski_backend::Input;
use kamski_core::DeclarationError;
use serde_json::Value;

/// Whether user verification (biometric/PIN) is required.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UserVerification {
    Required,
    Preferred,
}

impl UserVerification {
    pub fn as_str(&self) -> &'static str {
        match self {
            UserVerification::Required => "required",
            UserVerification::Preferred => "preferred",
        }
    }
}

/// The relying-party policy for one ceremony. Resolved per request
/// through the app callback (the ctx-derived policy of A-20) and
/// validated before any options are issued.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PasskeyPolicy {
    pub rp_id: String,
    pub rp_name: String,
    /// Serialized origins the client data may carry.
    pub origins: Vec<String>,
    pub user_verification: UserVerification,
    pub timeout_ms: u64,
    pub challenge_ttl_ms: u64,
}

impl PasskeyPolicy {
    pub fn new(rp_id: impl Into<String>, origins: Vec<String>) -> PasskeyPolicy {
        let rp_id = rp_id.into();
        PasskeyPolicy {
            rp_name: rp_id.clone(),
            rp_id,
            origins,
            user_verification: UserVerification::Required,
            timeout_ms: 60_000,
            challenge_ttl_ms: 5 * 60 * 1000,
        }
    }

    pub fn validate(&self) -> Result<(), DeclarationError> {
        let fail = |message: String| DeclarationError(format!("passkey policy: {message}"));
        // An RP id is a registrable domain suffix: no scheme, port,
        // or path, lowercase labels.
        let rp_ok = !self.rp_id.is_empty()
            && self.rp_id.len() <= 253
            && self.rp_id == self.rp_id.to_ascii_lowercase()
            && self.rp_id.split('.').all(|label| {
                !label.is_empty()
                    && label.len() <= 63
                    && label
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                    && !label.starts_with('-')
                    && !label.ends_with('-')
            });
        if !rp_ok {
            return Err(fail(format!(
                "rp_id {:?} is not a domain name; declare the relying party \
                 domain, such as \"example.com\", without scheme or port",
                self.rp_id
            )));
        }
        if self.origins.is_empty() {
            return Err(fail(
                "no origins are declared; declare the serialized origins \
                 browsers reach the site at, such as \"https://example.com\""
                    .to_string(),
            ));
        }
        for origin in &self.origins {
            if !valid_origin(origin) {
                return Err(fail(format!(
                    "origin {origin:?} is not a serialized https origin; \
                     declare origins such as \"https://example.com\" (http \
                     only for localhost)"
                )));
            }
            // The origin host must be the RP id or a subdomain of
            // it, or no browser will ever produce matching client
            // data.
            let host = origin
                .split_once("://")
                .map(|(_, rest)| rest.split(':').next().unwrap_or(""))
                .unwrap_or("");
            if host != self.rp_id && !host.ends_with(&format!(".{}", self.rp_id)) {
                return Err(fail(format!(
                    "origin {origin:?} host is not the rp_id {:?} or a \
                     subdomain of it; align the RP id with the site origin",
                    self.rp_id
                )));
            }
        }
        if self.timeout_ms == 0 || self.challenge_ttl_ms == 0 {
            return Err(fail(
                "timeout_ms and challenge_ttl_ms must be positive; declare \
                 how long the ceremony and its challenge live"
                    .to_string(),
            ));
        }
        Ok(())
    }
}

fn valid_origin(origin: &str) -> bool {
    let Some((scheme, authority)) = origin.split_once("://") else {
        return false;
    };
    if authority.is_empty()
        || authority.contains(['/', '?', '#', '@'])
        || origin.chars().any(|c| c.is_control() || c == ' ')
    {
        return false;
    }
    let host = authority.split(':').next().unwrap_or("");
    scheme == "https" || (scheme == "http" && matches!(host, "localhost" | "127.0.0.1"))
}

/// Resolve the policy for one request; `Err` or an invalid policy
/// refuses before options are issued (A-20).
pub type ResolvePasskeyPolicy = Arc<dyn Fn(&Input) -> Result<PasskeyPolicy, String> + Send + Sync>;

/// A policy resolver that always answers the same declaration.
pub fn static_passkey_policy(policy: PasskeyPolicy) -> ResolvePasskeyPolicy {
    Arc::new(move |_| Ok(policy.clone()))
}

/// The user a registration ceremony is for, from the session.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PasskeyUser {
    /// Stable user handle; sent to the authenticator base64url.
    pub id: Vec<u8>,
    pub name: String,
    pub display_name: String,
}

/// Session data -> the registering user; `None` fails closed.
pub type PasskeyUserFromSession = Arc<dyn Fn(&Value) -> Option<PasskeyUser> + Send + Sync>;
/// Credential ids already registered for the user (excluded from a
/// new registration so one authenticator is not enrolled twice).
pub type ExcludeCredentialIds =
    Arc<dyn Fn(&PasskeyUser) -> Result<Vec<Vec<u8>>, String> + Send + Sync>;

/// A credential as registration verified it, for the app to store.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RegisteredCredential {
    pub credential_id: Vec<u8>,
    /// Raw COSE public key bytes; decode at authentication time.
    pub public_key_cose: Vec<u8>,
    pub algorithm: i64,
    pub sign_count: u32,
    pub transports: Vec<String>,
}

pub type SavePasskeyCredential =
    Arc<dyn Fn(&PasskeyUser, &RegisteredCredential) -> Result<(), String> + Send + Sync>;

/// A stored credential as authentication looks it up.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredPasskeyCredential {
    pub user_id: String,
    /// The user handle issued at registration, when the app keeps
    /// one; a presented userHandle must match it.
    pub user_handle: Option<Vec<u8>>,
    pub public_key_cose: Vec<u8>,
    pub sign_count: u32,
}

/// Credential id -> stored credential; `None` fails closed.
pub type FindPasskeyCredential =
    Arc<dyn Fn(&[u8]) -> Result<Option<StoredPasskeyCredential>, String> + Send + Sync>;
/// Record the new sign count after a successful assertion.
pub type UpdatePasskeySignCount = Arc<dyn Fn(&[u8], u32) -> Result<(), String> + Send + Sync>;
/// Credential ids to offer in authentication options (empty for
/// discoverable-credential sign-in).
pub type AllowCredentialIds = Arc<dyn Fn(&Input) -> Result<Vec<Vec<u8>>, String> + Send + Sync>;
/// Session data for the authenticated user; `None` refuses.
pub type OnPasskeyAuthenticated =
    Arc<dyn Fn(&str, &[u8]) -> Result<Option<Value>, String> + Send + Sync>;
