//! Password change endpoint (spec A-16): session + CSRF required
//! (declared as capabilities, checked at declaration time), the
//! current password verified through the app, and the change made
//! through the transactional store contract — expected-hash check,
//! new hash, epoch increment, and reset-token invalidation in one
//! step. A wrong current password and a credential changed
//! underneath the request answer the same uniform 400.

use std::sync::Arc;

use kamski_backend::{Endpoint, HandlerResult, RateLimit, StoreScopeDeclaration};
use kamski_core::{DeclarationError, Requirement};
use kamski_stores::{
    Atomicity, ExpectedHash, PasswordChangeStore, Scope, check_scope, require_atomicity,
};
use serde_json::{Value, json};

use crate::endpoint_common::{
    PasswordPolicy, body_str, check_endpoint_path, error_result, error_schema, internal_error,
    object_schema, ok_epoch_schema, require_rate_limits,
};
use crate::password::PasswordHasher;
use crate::requirements::{csrf_requirement, session_requirement, session_requirement_store_scope};
use crate::session::SessionManager;

/// The signed-in session the change acts on, as resolved by the
/// session requirement.
#[derive(Clone, Debug, PartialEq)]
pub struct ChangeSession {
    pub id: String,
    pub data: Value,
}

/// Verify the current password for `user_id`: `None` for a
/// mismatch, otherwise the expected stored hash the change must
/// still find — or `ExpectedHash::NoRow` when no credential row
/// exists yet and this change materializes it (A-16).
pub type VerifyCurrentPassword =
    Arc<dyn Fn(&str, &str) -> Result<Option<ExpectedHash>, String> + Send + Sync>;
/// The user id for the signed-in session; `None` fails closed.
pub type ChangeUserId = Arc<dyn Fn(&ChangeSession) -> Option<String> + Send + Sync>;
/// What changed, handed to `on_changed`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PasswordChanged {
    pub user_id: String,
    pub epoch: i64,
}
/// Move the current session to the new epoch (for example
/// `update_session` with the new version). Without this hook the
/// current session is signed out with the rest (A-16).
pub type OnPasswordChanged =
    Arc<dyn Fn(&PasswordChanged, &ChangeSession) -> Result<(), String> + Send + Sync>;

pub struct PasswordChangeConfig {
    pub path: String,
    pub manager: Arc<SessionManager>,
    pub store: Arc<dyn PasswordChangeStore>,
    pub expected_scope: Option<Scope>,
    pub hasher: Arc<PasswordHasher>,
    pub password_policy: PasswordPolicy,
    pub user_id: ChangeUserId,
    pub verify_current_password: VerifyCurrentPassword,
    pub on_changed: Option<OnPasswordChanged>,
    /// Mandatory (spec A-16). `password_change_rate_limit(store)` is
    /// the recommended default: failures per session, cleared on
    /// success.
    pub rate_limits: Vec<RateLimit>,
}

impl PasswordChangeConfig {
    pub fn new(
        manager: Arc<SessionManager>,
        store: Arc<dyn PasswordChangeStore>,
        hasher: Arc<PasswordHasher>,
        user_id: ChangeUserId,
        verify_current_password: VerifyCurrentPassword,
    ) -> PasswordChangeConfig {
        PasswordChangeConfig {
            path: "/api/password-change".to_string(),
            manager,
            store,
            expected_scope: None,
            hasher,
            password_policy: PasswordPolicy::default(),
            user_id,
            verify_current_password,
            on_changed: None,
            rate_limits: Vec::new(),
        }
    }
}

/// The requirements the change endpoint declares: a session from
/// this manager, then CSRF bound to it. Named so an app assembling
/// its own endpoint declares the same wiring.
pub fn password_change_requirements(manager: Arc<SessionManager>) -> Vec<Box<dyn Requirement>> {
    vec![
        Box::new(session_requirement(manager.clone())),
        Box::new(csrf_requirement(manager)),
    ]
}

/// `POST <path>` with `{ currentPassword, newPassword }` under
/// session + CSRF. Success answers `{ ok: true, epoch }`; the
/// epoch increment signs out the user's other sessions, and the
/// current session survives only when `on_changed` moves it to the
/// new epoch — otherwise it is destroyed and clearing cookies are
/// attached.
pub fn password_change_endpoint(
    config: PasswordChangeConfig,
) -> Result<Endpoint, DeclarationError> {
    let label = "password change endpoint";
    check_endpoint_path(label, &config.path)?;
    require_rate_limits(
        label,
        &config.rate_limits,
        "password_change_rate_limit(store)",
    )?;
    require_atomicity(label, Atomicity::Transactional, config.store.atomicity())?;
    if let Some(scope) = config.expected_scope {
        check_scope(label, scope, config.store.scope())?;
    }
    let PasswordChangeConfig {
        path,
        manager,
        store,
        hasher,
        password_policy,
        user_id,
        verify_current_password,
        on_changed,
        rate_limits,
        ..
    } = config;
    let store_scope = store.scope();
    let session_capability = manager.session_capability();
    Endpoint::builder()
        .method("POST")
        .path(&path)
        .requires(password_change_requirements(manager.clone()))
        .requirement_headers(vec!["x-csrf-token"])
        .body(object_schema(vec![
            (
                "currentPassword",
                crate::endpoint_common::string_schema(Some(1), Some(1024)),
            ),
            ("newPassword", password_policy.schema()),
        ]))
        .output(ok_epoch_schema())
        .errors(vec![(400, error_schema()), (500, error_schema())])
        .rate_limits(rate_limits)
        .store_scopes(vec![
            session_requirement_store_scope(&manager),
            StoreScopeDeclaration::endpoint("password-change", store_scope),
        ])
        .build(move |input, resolved| {
            let Some(session_value) = resolved.get_capability(session_capability) else {
                return internal_error();
            };
            let session = ChangeSession {
                id: session_value
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                data: session_value.get("data").cloned().unwrap_or(Value::Null),
            };
            let Some(user_id) = user_id(&session) else {
                return internal_error();
            };
            let current = body_str(&input.body, "currentPassword").unwrap_or("");
            let new_password = body_str(&input.body, "newPassword").unwrap_or("");
            let expected = match verify_current_password(&user_id, current) {
                Ok(Some(expected)) => expected,
                // A mismatch and a concurrent change (below) are
                // one uniform answer.
                Ok(None) => return error_result(400, "invalid_current_password"),
                Err(_) => return internal_error(),
            };
            let new_hash = hasher.hash(new_password);
            let outcome = match store.change_password_updating_epoch_and_invalidating_reset_tokens(
                &user_id, &expected, &new_hash,
            ) {
                Ok(Some(outcome)) => outcome,
                Ok(None) => return error_result(400, "invalid_current_password"),
                Err(_) => return internal_error(),
            };
            let changed = PasswordChanged {
                user_id,
                epoch: outcome.epoch,
            };
            let body = json!({ "ok": true, "epoch": outcome.epoch });
            match &on_changed {
                Some(on_changed) => match on_changed(&changed, &session) {
                    Ok(()) => HandlerResult::value(body),
                    // The password already changed; only moving the
                    // session failed, and the stale session will
                    // fail its version check.
                    Err(_) => internal_error(),
                },
                None => match manager.destroy_session_by_id(&session.id) {
                    Ok(cookies) => HandlerResult::with_cookies(body, cookies),
                    Err(_) => internal_error(),
                },
            }
        })
}
