use std::sync::{Arc, Mutex};

use kamski_auth::{
    OAuthConfig, OAuthHttpClient, OAuthIdentity, OAuthProvider, OAuthRuntime, SessionConfig,
    SessionManager, TokenExchangeRequest, TokenResponse, UserinfoRequest, oauth_endpoints,
    static_oauth_provider,
};
use kamski_backend::Router;
use kamski_core::{Method, Request, Response};
use kamski_stores::{MemoryAuthStateStore, MemorySessionStore, Scope};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

#[derive(Default)]
struct MockHttp {
    exchanges: Mutex<Vec<TokenExchangeRequest>>,
    fail_exchange: bool,
}

impl OAuthHttpClient for MockHttp {
    fn exchange_code(&self, request: &TokenExchangeRequest) -> Result<TokenResponse, String> {
        self.exchanges.lock().unwrap().push(request.clone());
        if self.fail_exchange {
            return Err("provider rejected the code".to_string());
        }
        Ok(TokenResponse {
            access_token: "access-token".to_string(),
            token_type: "Bearer".to_string(),
            expires_in_seconds: Some(3600),
            scope: None,
            id_token: None,
        })
    }

    fn fetch_userinfo(&self, request: &UserinfoRequest) -> Result<Value, String> {
        assert_eq!(request.access_token, "access-token");
        Ok(json!({
            "sub": "provider-user-1",
            "email": "maya@example.com",
            "email_verified": true,
        }))
    }
}

fn manager() -> Arc<SessionManager> {
    let mut config = SessionConfig::new(vec![7u8; 32], Arc::new(MemorySessionStore::new()));
    config.secure = false;
    Arc::new(SessionManager::new(config).unwrap())
}

fn provider() -> OAuthProvider {
    let mut provider = OAuthProvider::new(
        "example",
        "https://provider.example/oauth/authorize",
        "https://provider.example/oauth/token",
        "client-1",
    );
    provider.userinfo_url = Some("https://provider.example/oauth/userinfo".to_string());
    provider.scopes = vec!["openid".to_string(), "email".to_string()];
    provider.extra_params = vec![("access_type".to_string(), "offline".to_string())];
    provider
}

/// A permissive declared limit: these tests exercise endpoint
/// logic, and the mandatory declaration must not throttle them.
fn rate_limits() -> Vec<kamski_backend::RateLimit> {
    vec![kamski_backend::RateLimit::new(
        1000,
        3600,
        Arc::new(kamski_stores::MemoryRateLimitStore::new()),
    )]
}

fn fixture(http: Arc<MockHttp>) -> Router {
    fixture_with_manager(http).0
}

fn fixture_with_manager(http: Arc<MockHttp>) -> (Router, Arc<SessionManager>) {
    let runtime = OAuthRuntime::new(provider(), "https://example.com/api/oauth/callback");
    let manager = manager();
    let mut config = OAuthConfig::new(
        manager.clone(),
        Arc::new(MemoryAuthStateStore::new()),
        Scope::Process,
        static_oauth_provider(runtime),
        http,
        Arc::new(|_token, userinfo| {
            let userinfo = userinfo.ok_or("no userinfo")?;
            Ok(OAuthIdentity {
                subject: userinfo["sub"].as_str().unwrap_or("").to_string(),
                email: userinfo["email"].as_str().map(str::to_string),
                email_verified: userinfo["email_verified"].as_bool(),
                raw: Some(userinfo.clone()),
            })
        }),
        Arc::new(|identity| {
            // Email matching is the app's policy.
            Ok((identity.email.as_deref() == Some("maya@example.com")
                && identity.email_verified == Some(true))
            .then(|| json!({ "userId": "user-1", "subject": identity.subject })))
        }),
    );
    config.cookie_secure = false;
    config.rate_limits = rate_limits();
    config.success_path = "/dashboard".to_string();
    let (authorize, callback) = oauth_endpoints(config).unwrap();
    let mut router = Router::new();
    router.register(authorize).unwrap();
    router.register(callback).unwrap();
    (router, manager)
}

fn get(path: &str, query: &str, cookie: Option<&str>) -> Request {
    let mut headers = Vec::new();
    if let Some(cookie) = cookie {
        headers.push(("cookie".to_string(), cookie.to_string()));
    }
    Request::new(Method::Get, path, query, headers, Vec::new())
}

fn header<'a>(response: &'a Response, name: &str) -> Option<&'a str> {
    response.header(name)
}

fn query_param(url: &str, name: &str) -> String {
    url.split('?')
        .nth(1)
        .unwrap()
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value.to_string())
        .unwrap()
}

/// Run authorize and answer (state, state cookie pair, location).
fn authorize(router: &Router) -> (String, String, String) {
    let response = router.dispatch(&get("/api/oauth/authorize", "next=%2Fsettings", None));
    assert_eq!(response.status, 302);
    let location = header(&response, "location")
        .unwrap_or_else(|| {
            panic!(
                "{:?} {}",
                response.headers,
                String::from_utf8_lossy(&response.body)
            )
        })
        .to_string();
    let state = query_param(&location, "state");
    let cookie = response
        .headers
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case("set-cookie"))
        .map(|(_, value)| value.split(';').next().unwrap().to_string())
        .unwrap();
    assert!(cookie.starts_with("kamski_oauth_state="));
    (state, cookie, location)
}

#[test]
fn authorize_redirects_with_pkce_and_state_cookie() {
    let http = Arc::new(MockHttp::default());
    let router = fixture(http);
    let (state, _cookie, location) = authorize(&router);
    assert!(location.starts_with("https://provider.example/oauth/authorize?"));
    assert_eq!(query_param(&location, "response_type"), "code");
    assert_eq!(query_param(&location, "client_id"), "client-1");
    assert_eq!(query_param(&location, "code_challenge_method"), "S256");
    assert_eq!(query_param(&location, "scope"), "openid%20email");
    assert_eq!(query_param(&location, "access_type"), "offline");
    assert_eq!(state.len(), 43);
    assert_eq!(query_param(&location, "code_challenge").len(), 43);
}

#[test]
fn callback_exchanges_code_and_issues_session() {
    let http = Arc::new(MockHttp::default());
    let router = fixture(http.clone());
    let (state, cookie, location) = authorize(&router);
    let challenge = query_param(&location, "code_challenge");

    let response = router.dispatch(&get(
        "/api/oauth/callback",
        &format!("code=auth-code&state={state}"),
        Some(&cookie),
    ));
    assert_eq!(response.status, 302);
    assert_eq!(header(&response, "location"), Some("/settings"));
    let cookies: Vec<&str> = response
        .headers
        .iter()
        .filter(|(name, _)| name.eq_ignore_ascii_case("set-cookie"))
        .map(|(_, value)| value.as_str())
        .collect();
    assert!(
        cookies.iter().any(|c| c.starts_with("kamski_session=")),
        "{cookies:?}"
    );
    assert!(
        cookies
            .iter()
            .any(|c| c.starts_with("kamski_oauth_state=;")),
        "state cookie is cleared: {cookies:?}"
    );

    // The verifier the mock received hashes to the challenge.
    let exchanges = http.exchanges.lock().unwrap();
    assert_eq!(exchanges.len(), 1);
    assert_eq!(exchanges[0].code, "auth-code");
    let digest = Sha256::digest(exchanges[0].code_verifier.as_bytes());
    assert_eq!(base64url(&digest), challenge);

    // State is one-time: replaying the callback fails closed.
    let response = router.dispatch(&get(
        "/api/oauth/callback",
        &format!("code=auth-code&state={state}"),
        Some(&cookie),
    ));
    assert_eq!(response.status, 302);
    assert_eq!(
        header(&response, "location"),
        Some("/sign-in?error=oauth_failed")
    );
}

fn base64url(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

#[test]
fn callback_failures_fail_closed() {
    let http = Arc::new(MockHttp::default());
    let router = fixture(http.clone());

    // Provider error.
    let (state, cookie, _) = authorize(&router);
    let response = router.dispatch(&get(
        "/api/oauth/callback",
        &format!("error=access_denied&state={state}"),
        Some(&cookie),
    ));
    assert_eq!(
        header(&response, "location"),
        Some("/sign-in?error=oauth_failed")
    );

    // State cookie mismatch (a different browser).
    let (state, _cookie, _) = authorize(&router);
    let response = router.dispatch(&get(
        "/api/oauth/callback",
        &format!("code=auth-code&state={state}"),
        Some("kamski_oauth_state=someone-elses-state"),
    ));
    assert_eq!(
        header(&response, "location"),
        Some("/sign-in?error=oauth_failed")
    );
    assert!(http.exchanges.lock().unwrap().is_empty());

    // Unknown state.
    let response = router.dispatch(&get(
        "/api/oauth/callback",
        "code=auth-code&state=never-issued",
        Some("kamski_oauth_state=never-issued"),
    ));
    assert_eq!(
        header(&response, "location"),
        Some("/sign-in?error=oauth_failed")
    );
}

#[test]
fn exchange_failure_fails_closed() {
    let http = Arc::new(MockHttp {
        fail_exchange: true,
        ..MockHttp::default()
    });
    let router = fixture(http);
    let (state, cookie, _) = authorize(&router);
    let response = router.dispatch(&get(
        "/api/oauth/callback",
        &format!("code=auth-code&state={state}"),
        Some(&cookie),
    ));
    assert_eq!(
        header(&response, "location"),
        Some("/sign-in?error=oauth_failed")
    );
    assert!(
        !response
            .headers
            .iter()
            .any(|(_, value)| value.starts_with("kamski_session=")),
        "no session is issued"
    );
}

#[test]
fn provider_declaration_rejects_reserved_params_and_unsafe_urls() {
    let mut bad = provider();
    bad.extra_params = vec![("state".to_string(), "fixed".to_string())];
    let error = bad.validate().unwrap_err();
    assert!(
        error.0.contains("reserved") || error.0.contains("framework"),
        "{error}"
    );

    let mut bad = provider();
    bad.authorization_url = "http://provider.example/oauth/authorize".to_string();
    assert!(bad.validate().is_err());

    let mut bad = provider();
    bad.token_url = "https://user:pass@provider.example/token".to_string();
    assert!(bad.validate().is_err());

    let runtime = OAuthRuntime::new(provider(), "https://example.com/callback?x=1");
    assert!(runtime.validate().is_err());
}

#[test]
fn callback_destroys_the_presented_session() {
    let http = Arc::new(MockHttp::default());
    let (router, manager) = fixture_with_manager(http);
    // A session fixed before login must not survive it.
    let old = manager
        .create_session(json!({ "userId": "attacker-fixed" }))
        .unwrap();
    let old_cookie = old.set_cookie.split(';').next().unwrap().to_string();
    let (state, cookie, _location) = authorize(&router);
    let response = router.dispatch(&get(
        "/api/oauth/callback",
        &format!("code=auth-code&state={state}"),
        Some(&format!("{cookie}; {old_cookie}")),
    ));
    assert_eq!(response.status, 302);
    assert_eq!(header(&response, "location"), Some("/settings"));
    let read_old = manager
        .read_session(&get("/", "", Some(&old_cookie)))
        .unwrap();
    assert!(read_old.is_none(), "the presented session is destroyed");
}
