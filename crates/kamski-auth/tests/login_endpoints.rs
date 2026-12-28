//! Login/logout endpoints, mandatory rate limiting on the auth
//! endpoint group, and multi-process refusal of a process-scope
//! session store (spec A-10, A-31, B-50).

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use kamski_auth::{
    LoginConfig, LoginSuccess, LogoutConfig, OAuthConfig, OriginCheck, PasskeyConfig,
    PasswordChangeConfig, PasswordHasher, PasswordHasherConfig, PasswordResetConfirmConfig,
    PasswordResetRequestConfig, SessionConfig, SessionManager, login_endpoint, login_rate_limit,
    logout_endpoint, oauth_endpoints, passkey_endpoints, password_change_endpoint,
    password_reset_confirm_endpoint, password_reset_request_endpoint, static_oauth_provider,
    static_passkey_policy, static_site,
};
use kamski_backend::{Router, TestClient};
use kamski_stores::{
    MemoryAuthStateStore, MemoryMailOutboxStore, MemoryPasswordStore, MemoryRateLimitStore,
    MemorySessionStore, Scope,
};
use serde_json::{Value, json};

fn manager() -> Arc<SessionManager> {
    let mut config = SessionConfig::new(vec![7u8; 32], Arc::new(MemorySessionStore::new()));
    config.secure = false;
    config.origin_check = OriginCheck::Disabled;
    Arc::new(SessionManager::new(config).unwrap())
}

fn authenticate() -> kamski_auth::AuthenticateLogin {
    Arc::new(|attempt, _input| {
        Ok(
            (attempt.email == "maya@example.com" && attempt.password == "correct")
                .then(|| LoginSuccess::ok(json!({ "userId": "user-1" }))),
        )
    })
}

fn login_router(manager: Arc<SessionManager>) -> Router {
    let mut router = Router::new();
    router
        .register(
            login_endpoint(LoginConfig::new(
                manager.clone(),
                authenticate(),
                vec![login_rate_limit(Arc::new(MemoryRateLimitStore::new()))],
            ))
            .unwrap(),
        )
        .unwrap();
    router
        .register(logout_endpoint(LogoutConfig::new(manager)).unwrap())
        .unwrap();
    router
}

#[test]
fn login_issues_session_and_destroys_the_presented_one() {
    let manager = manager();
    let old = manager
        .create_session(json!({ "userId": "attacker-fixed" }))
        .unwrap();
    let old_cookie = old.set_cookie.split(';').next().unwrap().to_string();

    let mut client = TestClient::new(login_router(manager.clone()));
    let response = client
        .request("POST", "/api/login")
        .header("cookie", &old_cookie)
        .json(json!({ "email": "maya@example.com", "password": "correct" }))
        .send();
    assert_eq!(response.status(), 200);
    assert_eq!(response.json(), json!({ "ok": true }));
    let new_cookie = client.cookie("kamski_session").unwrap().to_string();
    assert!(!old_cookie.ends_with(&new_cookie));

    let read_old = manager
        .read_session(&kamski_core::Request::new(
            kamski_core::Method::Get,
            "/",
            "",
            vec![("cookie".to_string(), old_cookie)],
            Vec::new(),
        ))
        .unwrap();
    assert!(read_old.is_none(), "presented session destroyed");

    // Uniform failure, and a malformed email is validation.
    let wrong = client.post_json(
        "/api/login",
        json!({ "email": "maya@example.com", "password": "wrong" }),
    );
    let unknown = client.post_json(
        "/api/login",
        json!({ "email": "nobody@example.com", "password": "correct" }),
    );
    assert_eq!(wrong.status(), 401);
    assert_eq!(wrong.json(), unknown.json());
    assert_eq!(
        client
            .post_json(
                "/api/login",
                json!({ "email": "maya", "password": "correct" })
            )
            .status(),
        400
    );
}

#[test]
fn login_rate_limit_counts_failures_per_email_and_clears_on_success() {
    let manager = manager();
    let mut client = TestClient::new(login_router(manager));
    let attempt = |client: &mut TestClient, email: &str, password: &str| {
        client
            .post_json(
                "/api/login",
                json!({ "email": email, "password": password }),
            )
            .status()
    };
    for _ in 0..4 {
        assert_eq!(attempt(&mut client, "maya@example.com", "wrong"), 401);
    }
    assert_eq!(attempt(&mut client, "maya@example.com", "correct"), 200);
    // The success cleared the window: four more failures fit.
    for _ in 0..4 {
        assert_eq!(attempt(&mut client, "Maya@Example.com", "wrong"), 401);
    }
    assert_eq!(attempt(&mut client, "maya@example.com", "wrong"), 401);
    // The fifth failure filled the window; even the correct
    // password is refused, with retry-after.
    let denied = client.post_json(
        "/api/login",
        json!({ "email": "maya@example.com", "password": "correct" }),
    );
    assert_eq!(denied.status(), 429);
    assert!(denied.header("retry-after").is_some());
    // Another email keeps its own bucket.
    assert_eq!(attempt(&mut client, "aya@example.com", "wrong"), 401);
}

#[test]
fn logout_runs_hook_then_destroys_even_when_hook_fails() {
    let manager = manager();
    let hook_ran = Arc::new(AtomicBool::new(false));
    let hook_ran_in = hook_ran.clone();
    let fail_hook = Arc::new(AtomicBool::new(false));
    let fail_hook_in = fail_hook.clone();
    let mut logout = LogoutConfig::new(manager.clone());
    logout.on_logout = Some(Arc::new(move |session| {
        assert_eq!(session.data["userId"], "user-1");
        hook_ran_in.store(true, Ordering::SeqCst);
        if fail_hook_in.load(Ordering::SeqCst) {
            Err("audit down".to_string())
        } else {
            Ok(())
        }
    }));
    let mut router = Router::new();
    router
        .register(
            login_endpoint(LoginConfig::new(
                manager.clone(),
                authenticate(),
                vec![login_rate_limit(Arc::new(MemoryRateLimitStore::new()))],
            ))
            .unwrap(),
        )
        .unwrap();
    router.register(logout_endpoint(logout).unwrap()).unwrap();

    let mut client = TestClient::new(router);
    assert_eq!(client.post_json("/api/logout", json!({})).status(), 401);
    client.post_json(
        "/api/login",
        json!({ "email": "maya@example.com", "password": "correct" }),
    );
    let csrf = client.cookie("kamski_csrf").unwrap().to_string();
    // Without the CSRF token the logout is refused and the
    // session survives.
    assert_eq!(client.post_json("/api/logout", json!({})).status(), 403);
    let response = client
        .request("POST", "/api/logout")
        .header("x-csrf-token", &csrf)
        .json(json!({}))
        .send();
    assert_eq!(response.status(), 200);
    assert!(hook_ran.load(Ordering::SeqCst));
    assert_eq!(client.cookie("kamski_session"), None);

    // A failing hook answers 500 but the session is still ended.
    fail_hook.store(true, Ordering::SeqCst);
    client.post_json(
        "/api/login",
        json!({ "email": "maya@example.com", "password": "correct" }),
    );
    let csrf = client.cookie("kamski_csrf").unwrap().to_string();
    let response = client
        .request("POST", "/api/logout")
        .header("x-csrf-token", &csrf)
        .json(json!({}))
        .send();
    assert_eq!(response.status(), 500);
    assert_eq!(client.cookie("kamski_session"), None);
}

#[test]
fn rate_limit_is_mandatory_on_every_auth_endpoint() {
    let manager = manager();
    let error = login_endpoint(LoginConfig::new(
        manager.clone(),
        authenticate(),
        Vec::new(),
    ))
    .err()
    .unwrap();
    assert!(error.0.contains("no rate limit"), "{error}");
    assert!(error.0.contains("login_rate_limit"), "{error}");

    let outbox = MemoryMailOutboxStore::new();
    let store = Arc::new(MemoryPasswordStore::new(outbox));
    let error = password_reset_request_endpoint(PasswordResetRequestConfig::new(
        store.clone(),
        static_site(kamski_backend::Site::parse("https://example.com").unwrap()),
        Arc::new(|_, _| Ok(None)),
        Arc::new(|_, _| kamski_auth::ResetMail::new("s", "b")),
    ))
    .err()
    .unwrap();
    assert!(
        error.0.contains("password_reset_request_rate_limit"),
        "{error}"
    );

    let hasher = Arc::new(
        PasswordHasher::new(PasswordHasherConfig {
            iterations: 100,
            ..Default::default()
        })
        .unwrap(),
    );
    let error = password_reset_confirm_endpoint(PasswordResetConfirmConfig::new(
        store.clone(),
        hasher.clone(),
    ))
    .err()
    .unwrap();
    assert!(
        error.0.contains("password_reset_confirm_rate_limit"),
        "{error}"
    );

    let error = password_change_endpoint(PasswordChangeConfig::new(
        manager.clone(),
        store,
        hasher,
        Arc::new(|_| None),
        Arc::new(|_, _| Ok(None)),
    ))
    .err()
    .unwrap();
    assert!(error.0.contains("password_change_rate_limit"), "{error}");

    let error = oauth_endpoints(OAuthConfig::new(
        manager.clone(),
        Arc::new(MemoryAuthStateStore::new()),
        Scope::Process,
        static_oauth_provider(kamski_auth::OAuthRuntime::new(
            kamski_auth::OAuthProvider::new(
                "example",
                "https://provider.example/authorize",
                "https://provider.example/token",
                "client-1",
            ),
            "https://example.com/api/oauth/callback",
        )),
        Arc::new(NoHttp),
        Arc::new(|_, _| Err("unused".to_string())),
        Arc::new(|_| Ok(None)),
    ))
    .err()
    .unwrap();
    assert!(error.0.contains("oauth_callback_rate_limit"), "{error}");

    let error = passkey_endpoints(PasskeyConfig::new(
        manager,
        Arc::new(MemoryAuthStateStore::new()),
        Scope::Process,
        static_passkey_policy(kamski_auth::PasskeyPolicy::new(
            "example.com",
            vec!["https://example.com".to_string()],
        )),
        Arc::new(|_| None),
        Arc::new(|_, _| Ok(())),
        Arc::new(|_| Ok(None)),
        Arc::new(|_, _| Ok(())),
        Arc::new(|_, _| Ok(None)),
    ))
    .err()
    .unwrap();
    assert!(error.0.contains("passkey_rate_limit"), "{error}");
}

struct NoHttp;
impl kamski_auth::OAuthHttpClient for NoHttp {
    fn exchange_code(
        &self,
        _request: &kamski_auth::TokenExchangeRequest,
    ) -> Result<kamski_auth::TokenResponse, String> {
        Err("unused".to_string())
    }
    fn fetch_userinfo(&self, _request: &kamski_auth::UserinfoRequest) -> Result<Value, String> {
        Err("unused".to_string())
    }
}
