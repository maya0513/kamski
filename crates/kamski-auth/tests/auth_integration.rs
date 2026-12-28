//! Recommended rate-limit defaults, multi-process refusal, and
//! gate enforcement on the reset request endpoint.

use std::sync::Arc;

use kamski_auth::{
    LoginConfig, LoginSuccess, OriginCheck, PasswordResetRequestConfig, SessionConfig,
    SessionManager, login_endpoint, login_rate_limit, oauth_callback_rate_limit,
    passkey_rate_limit, password_change_rate_limit, password_reset_confirm_rate_limit,
    password_reset_request_endpoint, password_reset_request_rate_limit, session_requirement,
    session_requirement_store_scope, static_site,
};
use kamski_backend::{
    Endpoint, HandlerResult, OnMissingIp, Router, TestClient, TransportDeclaration,
};
use kamski_stores::{MemoryRateLimitStore, MemorySessionStore};
use serde_json::json;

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

#[test]
fn recommended_defaults_have_the_declared_shape() {
    let store = || Arc::new(MemoryRateLimitStore::new());
    let login = login_rate_limit(store());
    assert_eq!(login.limit, 5);
    assert!(login.reset_on_success);
    let request = password_reset_request_rate_limit(store());
    assert_eq!(request.limit, 3);
    let confirm = password_reset_confirm_rate_limit(store(), OnMissingIp::Shared);
    assert_eq!(confirm.on_missing_ip, Some(OnMissingIp::Shared));
    let change = password_change_rate_limit(store());
    assert!(matches!(change.key, kamski_backend::RateLimitKey::Session));
    assert_eq!(
        oauth_callback_rate_limit(store(), OnMissingIp::Reject).limit,
        30
    );
    assert_eq!(passkey_rate_limit(store(), OnMissingIp::Reject).limit, 30);
}

#[test]
fn multi_process_refuses_process_scope_session_store() {
    let manager = manager();
    // A session-requirement endpoint carrying the exposed scope.
    let mut router = Router::new();
    router
        .declare_transport(TransportDeclaration::multi_process())
        .unwrap();
    let endpoint = Endpoint::builder()
        .method("GET")
        .path("/api/me")
        .requires(vec![Box::new(session_requirement(manager.clone()))])
        .store_scopes(vec![session_requirement_store_scope(&manager)])
        .output(kamski_core::Schema::Object(vec![(
            "ok".to_string(),
            kamski_core::Schema::Boolean,
        )]))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .unwrap();
    let error = router.register(endpoint).err().unwrap();
    assert!(error.0.contains("\"session\" store"), "{error}");
    assert!(error.0.contains("multi-process"), "{error}");

    // The login endpoint declares its session store the same way.
    let mut router = Router::new();
    router
        .declare_transport(TransportDeclaration::multi_process())
        .unwrap();
    let endpoint = login_endpoint(LoginConfig::new(
        manager,
        authenticate(),
        vec![login_rate_limit(Arc::new(MemoryRateLimitStore::new()))],
    ))
    .unwrap();
    let error = router.register(endpoint).err().unwrap();
    assert!(error.0.contains("process scope"), "{error}");
}

#[test]
fn reset_request_default_limit_is_enforced_by_the_gate() {
    let stores = Arc::new(
        kamski_stores::SqliteStores::open_in_memory(kamski_stores::SqliteOptions {
            credential_table: Some(
                kamski_stores::CredentialTable::new(
                    "credentials",
                    "user_id",
                    "password_hash",
                    "epoch",
                    0,
                )
                .unwrap(),
            ),
            ..kamski_stores::SqliteOptions::default()
        })
        .unwrap(),
    );
    let mut config = PasswordResetRequestConfig::new(
        stores,
        static_site(kamski_backend::Site::parse("https://example.com").unwrap()),
        Arc::new(|_, _| Ok(None)),
        Arc::new(|_, _| kamski_auth::ResetMail::new("s", "b")),
    );
    config.rate_limits = vec![password_reset_request_rate_limit(Arc::new(
        MemoryRateLimitStore::new(),
    ))];
    let mut router = Router::new();
    router
        .register(password_reset_request_endpoint(config).unwrap())
        .unwrap();
    let mut client = TestClient::new(router);
    for _ in 0..3 {
        assert_eq!(
            client
                .post_json(
                    "/api/password-reset/request",
                    json!({ "email": "maya@example.com" })
                )
                .status(),
            200
        );
    }
    let denied = client.post_json(
        "/api/password-reset/request",
        json!({ "email": "Maya@Example.com" }),
    );
    assert_eq!(denied.status(), 429);
    assert!(denied.header("retry-after").is_some());
    // Unknown and known stay uniform under the limit; another
    // email keeps its own bucket.
    assert_eq!(
        client
            .post_json(
                "/api/password-reset/request",
                json!({ "email": "aya@example.com" })
            )
            .status(),
        200
    );
}
