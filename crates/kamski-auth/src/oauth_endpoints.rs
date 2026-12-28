//! OAuth authorize/callback endpoints (spec A-19): PKCE (S256) and
//! a one-time `state` in the auth state store, bound to the browser
//! by an HttpOnly state cookie. Every problem — state mismatch,
//! provider error, exchange failure, identity refusal — fails
//! closed to the failure path with no session issued.

use std::sync::Arc;

use kamski_backend::{Endpoint, HandlerResult, Input, ResponseHeader};
use kamski_core::{DeclarationError, Schema};
use kamski_stores::{AuthStateStore, Scope, check_scope};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::cookie::SameSite;
use crate::endpoint_common::{
    RateLimitDeclaration, b64url_encode, check_endpoint_path, check_rate_limit_slot, cookie_value,
    object_schema, percent_encode, random_bytes, sha256_hex, string_schema,
};
use crate::login::safe_return_path;
use crate::oauth_provider::{
    ExtractOAuthIdentity, OAuthHttpClient, OAuthRuntime, OnOAuthIdentity, ResolveOAuthProvider,
    TokenExchangeRequest, UserinfoRequest,
};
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
    pub rate_limit: Option<RateLimitDeclaration>,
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
            rate_limit: None,
            random: None,
        }
    }
}

fn redirect(location: &str, set_cookies: Vec<String>) -> HandlerResult {
    HandlerResult::Raw {
        content_type: "text/html".to_string(),
        body: b"<!doctype html><title>Redirect</title>".to_vec(),
        headers: vec![("location".to_string(), location.to_string())],
        set_cookies,
    }
}

fn location_header() -> ResponseHeader {
    ResponseHeader::required("location", string_schema(Some(1), None))
}

fn state_cookie(name: &str, value: &str, secure: bool, max_age: u64, path: &str) -> String {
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

fn failure_location(failure_path: &str) -> String {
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
fn resolve(config: &OAuthConfig, input: &Input) -> Result<OAuthRuntime, String> {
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
    check_rate_limit_slot(label, &config.rate_limit)?;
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
    let authorize = authorize_endpoint(config.clone())?;
    let callback = callback_endpoint(config)?;
    Ok((authorize, callback))
}

fn authorize_endpoint(config: Arc<OAuthConfig>) -> Result<Endpoint, DeclarationError> {
    Endpoint::builder()
        .method("GET")
        .path(&config.authorize_path)
        .public()
        .query(object_schema(vec![(
            "next",
            Schema::Optional(Box::new(string_schema(None, Some(2048)))),
        )]))
        .output_raw(vec!["text/html"])
        .status(302)
        .response_header(location_header())
        .build(move |input, _resolved| {
            let runtime = match resolve(&config, input) {
                Ok(runtime) => runtime,
                Err(_) => {
                    return redirect(&failure_location(&config.failure_path), Vec::new());
                }
            };
            let failure = runtime
                .failure_path
                .clone()
                .unwrap_or_else(|| config.failure_path.clone());
            let state = b64url_encode(&random_bytes(&config.random, 32));
            let verifier = b64url_encode(&random_bytes(&config.random, 32));
            let challenge = b64url_encode(&Sha256::digest(verifier.as_bytes()));
            let next = input
                .query
                .get("next")
                .and_then(Value::as_str)
                .map(|next| safe_return_path(Some(next), &config.success_path));
            let stored = json!({
                "provider": runtime.provider.id,
                "codeVerifier": verifier,
                "redirectUri": runtime.redirect_uri,
                "next": next,
            });
            let key = format!("oauth:state:{}", sha256_hex(state.as_bytes()));
            if config.store.put(&key, stored, config.state_ttl_ms).is_err() {
                return redirect(&failure_location(&failure), Vec::new());
            }
            let provider = &runtime.provider;
            let mut params: Vec<(String, String)> = vec![
                ("response_type".into(), "code".into()),
                ("client_id".into(), provider.client_id.clone()),
                ("redirect_uri".into(), runtime.redirect_uri.clone()),
                ("state".into(), state.clone()),
                ("code_challenge".into(), challenge),
                ("code_challenge_method".into(), "S256".into()),
            ];
            if !provider.scopes.is_empty() {
                params.push(("scope".into(), provider.scopes.join(" ")));
            }
            params.extend(provider.extra_params.iter().cloned());
            let query = params
                .iter()
                .map(|(name, value)| format!("{}={}", percent_encode(name), percent_encode(value)))
                .collect::<Vec<_>>()
                .join("&");
            let separator = if provider.authorization_url.contains('?') {
                "&"
            } else {
                "?"
            };
            let location = format!("{}{separator}{query}", provider.authorization_url);
            let cookie = state_cookie(
                &config.state_cookie_name,
                &state,
                config.cookie_secure,
                config.state_ttl_ms.div_ceil(1000),
                &config.callback_path,
            );
            redirect(&location, vec![cookie])
        })
}

fn callback_endpoint(config: Arc<OAuthConfig>) -> Result<Endpoint, DeclarationError> {
    let optional = || Schema::Optional(Box::new(string_schema(None, Some(4096))));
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
            // A fresh session id for the authenticated identity;
            // any pre-login session is not carried over (the
            // handler cannot see its cookie, and the new id is the
            // fixation defense).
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
