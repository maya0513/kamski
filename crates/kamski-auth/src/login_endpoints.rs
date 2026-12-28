//! Login and logout endpoints (spec A-10), assembled from the
//! login/logout parts: uniform credential failure, mandatory rate
//! limiting with the recommended email-keyed default available as
//! `login_rate_limit`, destruction of any session the browser
//! already carried, and a logout that runs the app hook before
//! destroying the session.
//!
//! Logout declares no rate limit: it is already session- and
//! CSRF-bound, it has no credential to guess, and limiting it
//! could only lock a signed-in user out of signing out.

use std::sync::Arc;

use kamski_backend::{Endpoint, HandlerResult, Input, RateLimit};
use kamski_core::{DeclarationError, Schema};
use serde_json::{Value, json};

use crate::endpoint_common::{
    body_str, check_endpoint_path, cookie_header_schema, error_result, error_schema,
    internal_error, object_schema, ok_schema, require_rate_limits, string_schema,
};
use crate::requirements::{
    csrf_requirement, endpoint_session_store_scope, session_requirement,
    session_requirement_store_scope,
};
use crate::session::SessionManager;

/// One login attempt as the app's authenticator sees it. The email
/// is the validated input value; normalize it the same way the
/// account lookup expects (the recommended rate limit keys by the
/// trimmed, lowercased form).
#[derive(Clone, Debug)]
pub struct LoginAttempt {
    pub email: String,
    pub password: String,
}

/// A successful authentication: the data the new session carries
/// and the response body. `output` must match the config's output
/// schema.
#[derive(Clone, Debug)]
pub struct LoginSuccess {
    pub session_data: Value,
    pub output: Value,
}

impl LoginSuccess {
    /// Success answering `{ ok: true }`, the default output.
    pub fn ok(session_data: Value) -> LoginSuccess {
        LoginSuccess {
            session_data,
            output: json!({ "ok": true }),
        }
    }
}

/// Authenticate one attempt: `Ok(Some(..))` signs in, `Ok(None)`
/// answers the uniform `401 { error: "invalid_credentials" }`
/// (unknown account and wrong password are indistinguishable —
/// use `verify_login_credentials` so both cost the same), and
/// `Err(..)` answers 500 without disguising an outage as a
/// credential failure.
pub type AuthenticateLogin =
    Arc<dyn Fn(&LoginAttempt, &Input) -> Result<Option<LoginSuccess>, String> + Send + Sync>;

pub struct LoginConfig {
    pub path: String,
    pub manager: Arc<SessionManager>,
    pub authenticate: AuthenticateLogin,
    /// Success body schema; `{ ok: true }` by default.
    pub output: Schema,
    /// Mandatory (spec A-10). `login_rate_limit(store)` is the
    /// recommended default: failures per normalized email, cleared
    /// on success.
    pub rate_limits: Vec<RateLimit>,
}

impl LoginConfig {
    pub fn new(
        manager: Arc<SessionManager>,
        authenticate: AuthenticateLogin,
        rate_limits: Vec<RateLimit>,
    ) -> LoginConfig {
        LoginConfig {
            path: "/api/login".to_string(),
            manager,
            authenticate,
            output: ok_schema(),
            rate_limits,
        }
    }
}

/// `POST <path>` with `{ email, password }`. The email is an email
/// schema, so a malformed address is a validation error rather
/// than a credential answer; unknown and wrong-password attempts
/// answer one uniform 401 and count against the rate limit. On
/// success any session the browser already carried is destroyed
/// before the authenticated session is issued, so a session id
/// fixed before login never becomes the authenticated id.
pub fn login_endpoint(config: LoginConfig) -> Result<Endpoint, DeclarationError> {
    let label = "login endpoint";
    check_endpoint_path(label, &config.path)?;
    require_rate_limits(label, &config.rate_limits, "login_rate_limit(store)")?;
    let LoginConfig {
        path,
        manager,
        authenticate,
        output,
        rate_limits,
    } = config;
    Endpoint::builder()
        .method("POST")
        .path(&path)
        .public()
        .headers(cookie_header_schema())
        .body(object_schema(vec![
            ("email", Schema::Email),
            // Bounded so hashing cost stays bounded; an empty
            // password is a credential failure, not a validation
            // error, so there is no minimum.
            ("password", string_schema(None, Some(1024))),
        ]))
        .output(output)
        .errors(vec![(401, error_schema()), (500, error_schema())])
        .rate_limits(rate_limits)
        .store_scopes(vec![endpoint_session_store_scope(&manager)])
        .build(move |input, _resolved| {
            let attempt = LoginAttempt {
                email: body_str(&input.body, "email").unwrap_or("").to_string(),
                password: body_str(&input.body, "password").unwrap_or("").to_string(),
            };
            let success = match authenticate(&attempt, input) {
                Ok(Some(success)) => success,
                Ok(None) => return error_result(401, "invalid_credentials"),
                Err(_) => return internal_error(),
            };
            // Destroy the presented session first; only then issue
            // the authenticated one. A store failure at either
            // step issues no cookie and answers 500.
            let cookie = input.headers.get("cookie").and_then(Value::as_str);
            if manager.destroy_presented_session(cookie).is_err() {
                return internal_error();
            }
            match manager.create_session(success.session_data) {
                Ok(created) => HandlerResult::with_cookies(
                    success.output,
                    vec![created.set_cookie, created.csrf_set_cookie],
                ),
                Err(_) => internal_error(),
            }
        })
}

/// The signed-in session a logout ends, as resolved by the session
/// requirement.
#[derive(Clone, Debug, PartialEq)]
pub struct LogoutSession {
    pub id: String,
    pub data: Value,
}

/// Runs with the session being ended, before it is destroyed (for
/// example to audit or revoke refresh tokens). `Err(..)` answers
/// 500 and the session is still destroyed: a failing hook must
/// not keep a user signed in against their intent.
pub type OnLogout = Arc<dyn Fn(&LogoutSession) -> Result<(), String> + Send + Sync>;

pub struct LogoutConfig {
    pub path: String,
    pub manager: Arc<SessionManager>,
    pub on_logout: Option<OnLogout>,
}

impl LogoutConfig {
    pub fn new(manager: Arc<SessionManager>) -> LogoutConfig {
        LogoutConfig {
            path: "/api/logout".to_string(),
            manager,
            on_logout: None,
        }
    }
}

/// `POST <path>` under session + CSRF, answering `{ ok: true }`
/// with clearing cookies. The app hook runs first; the session is
/// destroyed whether or not the hook succeeds.
pub fn logout_endpoint(config: LogoutConfig) -> Result<Endpoint, DeclarationError> {
    let label = "logout endpoint";
    check_endpoint_path(label, &config.path)?;
    let LogoutConfig {
        path,
        manager,
        on_logout,
    } = config;
    let session_capability = manager.session_capability();
    Endpoint::builder()
        .method("POST")
        .path(&path)
        .requires(vec![
            Box::new(session_requirement(manager.clone())),
            Box::new(csrf_requirement(manager.clone())),
        ])
        .requirement_headers(vec!["x-csrf-token"])
        .output(ok_schema())
        .error(500, error_schema())
        .store_scopes(vec![session_requirement_store_scope(&manager)])
        .build(move |_input, resolved| {
            let Some(session_value) = resolved.get_capability(session_capability) else {
                return internal_error();
            };
            let session = LogoutSession {
                id: session_value
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                data: session_value.get("data").cloned().unwrap_or(Value::Null),
            };
            let hook_failed = on_logout
                .as_ref()
                .is_some_and(|hook| hook(&session).is_err());
            match manager.destroy_session_by_id(&session.id) {
                Ok(cookies) if !hook_failed => {
                    HandlerResult::with_cookies(json!({ "ok": true }), cookies)
                }
                Ok(cookies) => HandlerResult::Error {
                    status: 500,
                    body: json!({ "error": "internal_error" }),
                    headers: Vec::new(),
                    set_cookies: cookies,
                },
                Err(_) => internal_error(),
            }
        })
}
