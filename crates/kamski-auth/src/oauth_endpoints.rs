//! OAuth authorize/callback endpoints (spec A-19): PKCE (S256) and
//! a one-time `state` in the auth state store, bound to the browser
//! by an HttpOnly state cookie. Every problem — state mismatch,
//! provider error, exchange failure, identity refusal — fails
//! closed to the failure path with no session issued.

use std::sync::Arc;

use kamski_backend::{
    Endpoint, HandlerResult, Input, RateLimit, ResponseHeader, StoreScopeDeclaration,
};
use kamski_core::{DeclarationError, Schema};
use kamski_stores::{AuthStateStore, Scope, check_scope};
use serde_json::Value;

use crate::cookie::SameSite;
use crate::endpoint_common::{
    check_endpoint_path, cookie_value, object_schema, require_rate_limits, sha256_hex,
    string_schema,
};
use crate::login::safe_return_path;
use crate::oauth_provider::{
    ExtractOAuthIdentity, OAuthHttpClient, OAuthRuntime, OnOAuthIdentity, ResolveOAuthProvider,
    TokenExchangeRequest, UserinfoRequest,
};
use crate::requirements::endpoint_session_store_scope;
use crate::session::SessionManager;
use crate::util::{RandomSource, constant_time_eq};

pub struct OAuthConfig {
    pub authorize_path: String,
    pub callback_path: String,
    pub manager: Arc<SessionManager>,
    pub store: Arc<dyn AuthStateStore>,
    /// Scope the challenge/state store must declare (A-19/A-20:
    /// scope declaration is mandatory for auth state).
    pub store_scope: Scope,
    pub resolve_provider: ResolveOAuthProvider,
    pub http: Arc<dyn OAuthHttpClient>,
    pub extract_identity: ExtractOAuthIdentity,
    pub on_identity: OnOAuthIdentity,
    /// Where a successful callback lands (a `next` query parameter
    /// on authorize, when safe, wins over this).
    pub success_path: String,
    /// Where every failure lands; may carry its own query string.
    pub failure_path: String,
    pub state_ttl_ms: u64,
    pub state_cookie_name: String,
    pub cookie_secure: bool,
    /// Mandatory on the callback (spec A-19).
    /// `oauth_callback_rate_limit(store, on_missing_ip)` is the
    /// recommended default: callback requests per client IP. The
    /// authorize endpoint is not limited by this declaration; its
    /// state entries are bounded by the auth state store.
    pub rate_limits: Vec<RateLimit>,
    pub random: Option<RandomSource>,
}

impl OAuthConfig {
    pub fn new(
        manager: Arc<SessionManager>,
        store: Arc<dyn AuthStateStore>,
        store_scope: Scope,
        resolve_provider: ResolveOAuthProvider,
        http: Arc<dyn OAuthHttpClient>,
        extract_identity: ExtractOAuthIdentity,
        on_identity: OnOAuthIdentity,
    ) -> OAuthConfig {
        OAuthConfig {
            authorize_path: "/api/oauth/authorize".to_string(),
            callback_path: "/api/oauth/callback".to_string(),
            manager,
            store,
            store_scope,
            resolve_provider,
            http,
            extract_identity,
            on_identity,
            success_path: "/".to_string(),
            failure_path: "/sign-in?error=oauth_failed".to_string(),
            state_ttl_ms: 10 * 60 * 1000,
            state_cookie_name: "kamski_oauth_state".to_string(),
            cookie_secure: true,
            rate_limits: Vec::new(),
            random: None,
        }
    }
}

pub(crate) fn redirect(location: &str, set_cookies: Vec<String>) -> HandlerResult {
    HandlerResult::Raw {
        content_type: "text/html".to_string(),
        body: b"<!doctype html><title>Redirect</title>".to_vec(),
        headers: vec![("location".to_string(), location.to_string())],
        set_cookies,
    }
}

pub(crate) fn location_header() -> ResponseHeader {
    ResponseHeader::required("location", string_schema(Some(1), None))
}

pub(crate) fn state_cookie(
    name: &str,
    value: &str,
    secure: bool,
    max_age: u64,
    path: &str,
) -> String {
    // SameSite=Lax: the callback is a top-level cross-site GET
    // redirect, which Strict would starve of the cookie.
    let mut cookie = format!(
        "{name}={value}; Path={path}; HttpOnly; SameSite={}",
        match SameSite::Lax {
            SameSite::Lax => "Lax",
            SameSite::Strict => "Strict",
        }
    );
    if secure {
        cookie.push_str("; Secure");
    }
    cookie.push_str(&format!("; Max-Age={max_age}"));
    cookie
}

pub(crate) fn failure_location(failure_path: &str) -> String {
    if failure_path.contains("error=") {
        failure_path.to_string()
    } else if failure_path.contains('?') {
        format!("{failure_path}&error=oauth_failed")
    } else {
        format!("{failure_path}?error=oauth_failed")
    }
}

/// Resolve and validate the runtime for one request; the declared
/// failure path is the fallback when resolution itself is invalid.
pub(crate) fn resolve(config: &OAuthConfig, input: &Input) -> Result<OAuthRuntime, String> {
    let runtime = (config.resolve_provider)(input)?;
    runtime.validate().map_err(|error| error.0)?;
    for path in [&runtime.success_path, &runtime.failure_path]
        .into_iter()
        .flatten()
    {
        if safe_return_path(Some(path), "/") != *path {
            return Err(format!("oauth path override {path:?} is not a safe path"));
        }
    }
    Ok(runtime)
}

/// The authorize + callback endpoint pair. Register both.
pub fn oauth_endpoints(config: OAuthConfig) -> Result<(Endpoint, Endpoint), DeclarationError> {
    let label = "oauth endpoints";
    check_endpoint_path(label, &config.authorize_path)?;
    check_endpoint_path(label, &config.callback_path)?;
    if config.authorize_path == config.callback_path {
        return Err(DeclarationError(
            "oauth endpoints declare one path for authorize and callback; \
             declare two paths so the provider redirect lands on the callback"
                .to_string(),
        ));
    }
    require_rate_limits(
        label,
        &config.rate_limits,
        "oauth_callback_rate_limit(store, on_missing_ip)",
    )?;
    check_scope(label, config.store_scope, config.store.scope())?;
    if config.state_ttl_ms == 0 {
        return Err(DeclarationError(
            "oauth endpoints state_ttl_ms is 0; declare a positive state \
             lifetime, for example 10 minutes"
                .to_string(),
        ));
    }
    for (field, path) in [
        ("success_path", &config.success_path),
        ("failure_path", &config.failure_path),
    ] {
        if safe_return_path(Some(path), "/") != *path {
            return Err(DeclarationError(format!(
                "oauth endpoints {field} {path:?} is not a safe same-origin \
                 path; declare an absolute path such as \"/sign-in\""
            )));
        }
    }
    let config = Arc::new(config);
    let authorize = crate::oauth_authorize::authorize_endpoint(config.clone())?;
    let callback = callback_endpoint(config)?;
    Ok((authorize, callback))
}

fn callback_endpoint(config: Arc<OAuthConfig>) -> Result<Endpoint, DeclarationError> {
    let optional = || Schema::Optional(Box::new(string_schema(None, Some(4096))));
    let rate_limits = config.rate_limits.clone();
    Endpoint::builder()
        .method("GET")
        .path(&config.callback_path)
        .public()
        .query(object_schema(vec![
            ("code", optional()),
            ("state", optional()),
            ("error", optional()),
            ("error_description", optional()),
        ]))
        .headers(object_schema(vec![(
            "cookie",
            Schema::Optional(Box::new(string_schema(None, Some(8192)))),
        )]))
        .output_raw(vec!["text/html"])
        .status(302)
        .response_header(location_header())
        .rate_limits(rate_limits)
        .store_scopes(vec![
            endpoint_session_store_scope(&config.manager),
            StoreScopeDeclaration::endpoint("auth-state", config.store.scope()),
        ])
        .build(move |input, _resolved| {
            let clear_cookie = state_cookie(
                &config.state_cookie_name,
                "",
                config.cookie_secure,
                0,
                &config.callback_path,
            );
            let runtime = match resolve(&config, input) {
                Ok(runtime) => runtime,
                Err(_) => {
                    return redirect(&failure_location(&config.failure_path), vec![clear_cookie]);
                }
            };
            let failure = runtime
                .failure_path
                .clone()
                .unwrap_or_else(|| config.failure_path.clone());
            let fail = |config: &OAuthConfig| {
                redirect(
                    &failure_location(&failure),
                    vec![state_cookie(
                        &config.state_cookie_name,
                        "",
                        config.cookie_secure,
                        0,
                        &config.callback_path,
                    )],
                )
            };
            let query_str = |field: &str| {
                input
                    .query
                    .get(field)
                    .and_then(Value::as_str)
                    .map(str::to_string)
            };
            let state = query_str("state");
            // Take the state first, whatever else is wrong, so a
            // presented state can never be replayed.
            let stored = state.as_ref().and_then(|state| {
                let key = format!("oauth:state:{}", sha256_hex(state.as_bytes()));
                config.store.take(&key).ok().flatten()
            });
            if query_str("error").is_some() {
                return fail(&config);
            }
            let (Some(code), Some(state), Some(stored)) = (query_str("code"), state, stored) else {
                return fail(&config);
            };
            let cookie_state = input
                .headers
                .get("cookie")
                .and_then(Value::as_str)
                .and_then(|header| cookie_value(header, &config.state_cookie_name));
            let cookie_ok = cookie_state
                .as_ref()
                .is_some_and(|presented| constant_time_eq(presented.as_bytes(), state.as_bytes()));
            let provider_ok = stored.get("provider").and_then(Value::as_str)
                == Some(runtime.provider.id.as_str());
            let verifier = stored
                .get("codeVerifier")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let redirect_uri = stored
                .get("redirectUri")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if !cookie_ok || !provider_ok || verifier.is_empty() || redirect_uri.is_empty() {
                return fail(&config);
            }
            let token = match config.http.exchange_code(&TokenExchangeRequest {
                token_url: runtime.provider.token_url.clone(),
                code,
                code_verifier: verifier,
                redirect_uri,
                client_id: runtime.provider.client_id.clone(),
                client_secret: runtime.provider.client_secret.clone(),
            }) {
                Ok(token) if !token.access_token.is_empty() => token,
                _ => return fail(&config),
            };
            let userinfo = match &runtime.provider.userinfo_url {
                Some(url) => match config.http.fetch_userinfo(&UserinfoRequest {
                    userinfo_url: url.clone(),
                    access_token: token.access_token.clone(),
                }) {
                    Ok(userinfo) => Some(userinfo),
                    Err(_) => return fail(&config),
                },
                None => None,
            };
            let identity = match (config.extract_identity)(&token, userinfo.as_ref()) {
                Ok(identity) if !identity.subject.is_empty() => identity,
                _ => return fail(&config),
            };
            let session_data = match (config.on_identity)(&identity) {
                Ok(Some(data)) => data,
                _ => return fail(&config),
            };
            // Destroy any session the browser already carried —
            // the declared cookie header makes it visible — before
            // issuing the authenticated one, so a pre-login id
            // never survives authentication (fixation defense).
            let cookie = input.headers.get("cookie").and_then(Value::as_str);
            if config.manager.destroy_presented_session(cookie).is_err() {
                return fail(&config);
            }
            let created = match config.manager.create_session(session_data) {
                Ok(created) => created,
                Err(_) => return fail(&config),
            };
            let next = stored
                .get("next")
                .and_then(Value::as_str)
                .map(|next| safe_return_path(Some(next), &config.success_path))
                .unwrap_or_else(|| {
                    runtime
                        .success_path
                        .clone()
                        .unwrap_or_else(|| config.success_path.clone())
                });
            redirect(
                &next,
                vec![created.set_cookie, created.csrf_set_cookie, clear_cookie],
            )
        })
}
