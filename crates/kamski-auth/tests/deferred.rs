use std::sync::Arc;

use kamski_auth::{
    DeferredSessionManager, DeferredSessionStore, OriginCheck, SessionConfig, SessionManager,
};
use kamski_backend::{Endpoint, HandlerResult, Router};
use kamski_core::{Method, Request, Schema};
use kamski_stores::{MemorySessionStore, Scope, SessionStore};
use serde_json::{Value, json};

fn config(store: Arc<dyn SessionStore>) -> SessionConfig {
    let mut config = SessionConfig::new(vec![7u8; 32], store);
    config.secure = false;
    config.origin_check = OriginCheck::Disabled;
    config
}

fn get(path: &str, headers: Vec<(String, String)>) -> Request {
    Request::new(Method::Get, path, "", headers, Vec::new())
}

#[test]
fn deferred_store_binds_once_with_scope_check() {
    let deferred = DeferredSessionStore::declare(Scope::Host);
    assert!(!deferred.is_bound());
    // Unbound use is an error, never an absent session.
    assert!(deferred.get("x").is_err());

    let memory: Arc<dyn SessionStore> = Arc::new(MemorySessionStore::new());
    let error = deferred.bind(memory.clone()).unwrap_err();
    assert!(error.0.contains("scope"), "{error}");

    let deferred = DeferredSessionStore::declare(Scope::Process);
    deferred.bind(memory.clone()).unwrap();
    assert!(deferred.is_bound());
    deferred.bind(memory).unwrap();
    let other: Arc<dyn SessionStore> = Arc::new(MemorySessionStore::new());
    assert!(deferred.bind(other).is_err());
    deferred
        .set("id-1", json!({ "userId": "u" }), None)
        .unwrap();
    assert_eq!(
        deferred.get("id-1").unwrap().unwrap().data,
        json!({ "userId": "u" })
    );
}

#[test]
fn deferred_manager_requirements_declare_before_bind() {
    let deferred = Arc::new(DeferredSessionManager::declare(
        Scope::Process,
        Arc::new(config),
    ));
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/api/me")
                .requires(vec![
                    Box::new(deferred.session_requirement()),
                    Box::new(deferred.csrf_requirement()),
                    Box::new(
                        deferred
                            .role_requirement(vec!["viewer".into(), "admin".into()], "viewer")
                            .unwrap(),
                    ),
                ])
                .requirement_headers(vec!["x-csrf-token"])
                .store_scopes(vec![deferred.requirement_store_scope()])
                .output(Schema::Object(vec![("ok".to_string(), Schema::Boolean)]))
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();

    // Before bind: fail closed with 500, not 401.
    let response = router.dispatch(&get("/api/me", Vec::new()));
    assert_eq!(response.status, 500);
    assert!(deferred.manager().is_err());

    // Scope mismatch is refused at bind.
    let host_deferred = DeferredSessionManager::declare(Scope::Host, Arc::new(config));
    let memory: Arc<dyn SessionStore> = Arc::new(MemorySessionStore::new());
    assert!(host_deferred.bind(memory.clone()).is_err());

    deferred.bind(memory.clone()).unwrap();
    deferred.bind(memory).unwrap();
    let manager: Arc<SessionManager> = deferred.manager().unwrap();
    let created = manager
        .create_session(json!({ "userId": "user-1", "role": "admin" }))
        .unwrap();
    let headers = vec![
        (
            "cookie".to_string(),
            created.set_cookie.split(';').next().unwrap().to_string(),
        ),
        (
            "x-csrf-token".to_string(),
            manager.csrf_token(&created.session.id),
        ),
    ];
    let response = router.dispatch(&get("/api/me", headers));
    assert_eq!(response.status, 200);
    let body: Value = serde_json::from_slice(&response.body).unwrap();
    assert_eq!(body, json!({ "ok": true }));

    // Signed out after bind: the ordinary 401.
    let response = router.dispatch(&get("/api/me", Vec::new()));
    assert_eq!(response.status, 401);
}
