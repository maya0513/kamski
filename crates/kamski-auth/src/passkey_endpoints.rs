//! Passkey options/verify endpoints (spec A-20). Registration
//! requires session + CSRF; authentication is public and issues a
//! session on success. Challenges are one-time auth-state entries
//! taken before verification, so a presented challenge cannot be
//! replayed even after a failed ceremony. Every ceremony failure
//! answers one uniform `400 { error: "passkey_failed" }`.

use std::sync::Arc;

use kamski_backend::{Endpoint, HandlerResult, RateLimit};
use kamski_core::{DeclarationError, Schema};
use kamski_stores::{AuthStateStore, Scope, check_scope};
use serde_json::{Value, json};

use crate::endpoint_common::{
    b64url_decode, b64url_encode, check_endpoint_path, error_result, internal_error, object_schema,
    random_bytes, require_rate_limits, sha256_hex, string_schema,
};
use crate::passkey_authenticate::{authentication_options, authentication_verify};
use crate::passkey_ceremony::{
    AllowCredentialIds, ExcludeCredentialIds, FindPasskeyCredential, OnPasskeyAuthenticated,
    PasskeyPolicy, PasskeyUser, PasskeyUserFromSession, ResolvePasskeyPolicy,
    SavePasskeyCredential, UpdatePasskeySignCount,
};
use crate::passkey_register::{registration_options, registration_verify};
use crate::session::SessionManager;
use crate::util::RandomSource;

pub struct PasskeyConfig {
    pub registration_options_path: String,
    pub registration_verify_path: String,
    pub authentication_options_path: String,
    pub authentication_verify_path: String,
    pub manager: Arc<SessionManager>,
    pub store: Arc<dyn AuthStateStore>,
    /// Scope the challenge store must declare (A-20).
    pub store_scope: Scope,
    pub resolve_policy: ResolvePasskeyPolicy,
    pub user_from_session: PasskeyUserFromSession,
    pub exclude_credential_ids: Option<ExcludeCredentialIds>,
    pub save_credential: SavePasskeyCredential,
    pub find_credential: FindPasskeyCredential,
    pub update_sign_count: UpdatePasskeySignCount,
    pub allow_credential_ids: Option<AllowCredentialIds>,
    pub on_authenticated: OnPasskeyAuthenticated,
    /// Mandatory on all four ceremony endpoints (spec A-20).
    /// `passkey_rate_limit(store, on_missing_ip)` is the recommended
    /// default: requests per client IP, each endpoint keeping its
    /// own bucket.
    pub rate_limits: Vec<RateLimit>,
    pub random: Option<RandomSource>,
}

impl PasskeyConfig {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        manager: Arc<SessionManager>,
        store: Arc<dyn AuthStateStore>,
        store_scope: Scope,
        resolve_policy: ResolvePasskeyPolicy,
        user_from_session: PasskeyUserFromSession,
        save_credential: SavePasskeyCredential,
        find_credential: FindPasskeyCredential,
        update_sign_count: UpdatePasskeySignCount,
        on_authenticated: OnPasskeyAuthenticated,
    ) -> PasskeyConfig {
        PasskeyConfig {
            registration_options_path: "/api/passkey/register/options".to_string(),
            registration_verify_path: "/api/passkey/register/verify".to_string(),
            authentication_options_path: "/api/passkey/authenticate/options".to_string(),
            authentication_verify_path: "/api/passkey/authenticate/verify".to_string(),
            manager,
            store,
            store_scope,
            resolve_policy,
            user_from_session,
            exclude_credential_ids: None,
            save_credential,
            find_credential,
            update_sign_count,
            allow_credential_ids: None,
            on_authenticated,
            rate_limits: Vec::new(),
            random: None,
        }
    }
}

pub(crate) fn failed() -> HandlerResult {
    error_result(400, "passkey_failed")
}

pub(crate) fn resolve_policy(
    config: &PasskeyConfig,
    input: &kamski_backend::Input,
) -> Result<PasskeyPolicy, Box<HandlerResult>> {
    let policy = (config.resolve_policy)(input).map_err(|_| Box::new(internal_error()))?;
    // An invalid policy refuses before options are issued (A-20).
    policy.validate().map_err(|_| Box::new(internal_error()))?;
    Ok(policy)
}

pub(crate) fn issue_challenge(
    config: &PasskeyConfig,
    policy: &PasskeyPolicy,
    kind: &str,
    user: Option<&PasskeyUser>,
) -> Result<String, Box<HandlerResult>> {
    let challenge = random_bytes(&config.random, 32);
    let stored = json!({
        "kind": kind,
        "challenge": b64url_encode(&challenge),
        "userId": user.map(|user| b64url_encode(&user.id)),
    });
    let key = format!("passkey:challenge:{}", sha256_hex(&challenge));
    config
        .store
        .put(&key, stored, policy.challenge_ttl_ms)
        .map_err(|_| Box::new(internal_error()))?;
    Ok(b64url_encode(&challenge))
}

/// Take the challenge entry a clientDataJSON names, before any
/// verification, so it cannot be replayed. Answers the stored
/// entry and the presented challenge bytes.
pub(crate) fn take_challenge(
    config: &PasskeyConfig,
    client_data_json: &[u8],
    kind: &str,
) -> Result<(Value, Vec<u8>), Box<HandlerResult>> {
    let parsed: Value = serde_json::from_slice(client_data_json).map_err(|_| Box::new(failed()))?;
    let challenge = parsed
        .get("challenge")
        .and_then(Value::as_str)
        .and_then(b64url_decode)
        .ok_or_else(|| Box::new(failed()))?;
    let key = format!("passkey:challenge:{}", sha256_hex(&challenge));
    let stored = config
        .store
        .take(&key)
        .map_err(|_| internal_error())?
        .ok_or_else(|| Box::new(failed()))?;
    if stored.get("kind").and_then(Value::as_str) != Some(kind) {
        return Err(Box::new(failed()));
    }
    let issued = stored
        .get("challenge")
        .and_then(Value::as_str)
        .and_then(b64url_decode)
        .ok_or_else(|| Box::new(failed()))?;
    Ok((stored, issued))
}

pub(crate) fn credential_descriptors(ids: &[Vec<u8>]) -> Value {
    Value::Array(
        ids.iter()
            .map(|id| json!({ "type": "public-key", "id": b64url_encode(id) }))
            .collect(),
    )
}

pub(crate) fn descriptors_schema() -> Schema {
    Schema::Array {
        inner: Box::new(object_schema(vec![
            ("type", string_schema(None, None)),
            ("id", string_schema(None, None)),
        ])),
        min_length: None,
        max_length: None,
    }
}

pub(crate) fn number_schema() -> Schema {
    Schema::Number {
        int: true,
        min: None,
        max: None,
    }
}

pub(crate) fn session_user(
    config: &PasskeyConfig,
    resolved: &kamski_core::Resolved,
) -> Result<PasskeyUser, Box<HandlerResult>> {
    let session = resolved
        .get_capability(config.manager.session_capability())
        .ok_or_else(|| Box::new(internal_error()))?;
    let data = session.get("data").cloned().unwrap_or(Value::Null);
    (config.user_from_session)(&data).ok_or_else(|| Box::new(internal_error()))
}

pub(crate) fn verify_body_schema(response_fields: Vec<(&str, Schema)>) -> Schema {
    object_schema(vec![
        ("id", string_schema(Some(1), Some(2048))),
        ("type", string_schema(None, None)),
        ("response", object_schema(response_fields)),
    ])
}

pub(crate) fn b64_field() -> Schema {
    string_schema(Some(1), Some(262_144))
}

/// The four ceremony endpoints, in registration-options,
/// registration-verify, authentication-options,
/// authentication-verify order. Register all of them.
pub fn passkey_endpoints(
    config: PasskeyConfig,
) -> Result<(Endpoint, Endpoint, Endpoint, Endpoint), DeclarationError> {
    let label = "passkey endpoints";
    for path in [
        &config.registration_options_path,
        &config.registration_verify_path,
        &config.authentication_options_path,
        &config.authentication_verify_path,
    ] {
        check_endpoint_path(label, path)?;
    }
    require_rate_limits(
        label,
        &config.rate_limits,
        "passkey_rate_limit(store, on_missing_ip)",
    )?;
    check_scope(label, config.store_scope, config.store.scope())?;
    let config = Arc::new(config);
    Ok((
        registration_options(config.clone())?,
        registration_verify(config.clone())?,
        authentication_options(config.clone())?,
        authentication_verify(config)?,
    ))
}
