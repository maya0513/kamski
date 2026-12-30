use std::sync::Arc;

use kamski_backend::{
    Endpoint, HandlerResult, OnMissingIp, RateLimit, RateLimitKey, Router, SseOutput,
    TransportDeclaration,
};
use kamski_core::{Capability, Method, Prior, Request, Requirement, Response};
use kamski_stores::{MemoryRateLimitStore, RateDecision, RateLimitStore, Scope, StoreResult};
use kamski_validation::{Value, boolean, number, object, string};
use serde_json::json;

fn ok_endpoint(path: &str, limits: Vec<RateLimit>) -> Endpoint {
    Endpoint::builder()
        .method("POST")
        .path(path)
        .public()
        .output(object(vec![("ok", boolean())]))
        .rate_limits(limits)
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .unwrap()
}

#[derive(Default)]
struct SharedStore {
    inner: MemoryRateLimitStore,
}
impl RateLimitStore for SharedStore {
    fn consume(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision> {
        self.inner.consume(key, limit, window_ms)
    }
    fn peek(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision> {
        self.inner.peek(key, limit, window_ms)
    }
    fn record(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision> {
        self.inner.record(key, limit, window_ms)
    }
    fn reset(&self, key: &str) -> StoreResult<()> {
        self.inner.reset(key)
    }
    fn scope(&self) -> Scope {
        Scope::Shared
    }
}

#[test]
fn rate_limit_declaration_errors_name_the_fix() {
    let store = || Arc::new(MemoryRateLimitStore::new());
    let build = |limit: RateLimit| {
        Endpoint::builder()
            .method("POST")
            .path("/x")
            .public()
            .output(object(vec![("ok", boolean())]))
            .rate_limit(limit)
            .build(|_, _| HandlerResult::value(json!({ "ok": true })))
    };
    let error = build(RateLimit::new(1, 60, store()).key(RateLimitKey::Ip))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("onMissingIp"), "{error}");
    let error = build(RateLimit::new(1, 60, store()).on_missing_ip(OnMissingIp::Reject))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("inert"), "{error}");
    let error = build(RateLimit::new(1, 60, store()).key(RateLimitKey::Session))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("session requirement"), "{error}");
    let error = build(RateLimit::new(0, 60, store()))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("limit 0"), "{error}");
    let error = build(RateLimit::new(1, 0, store()))
        .err()
        .unwrap()
        .to_string();
    assert!(
        error.contains("rate limit 1 declares windowSeconds 0"),
        "{error}"
    );
    assert!(build(RateLimit::new(1, 1, store())).is_ok());
    assert!(build(RateLimit::new(1, u64::MAX / 1000, store())).is_ok());
    let error = build(RateLimit::new(1, u64::MAX / 1000 + 1, store()))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("windowSeconds"), "{error}");
    // 429 declared beside a limit, and a limit beside SSE.
    let error = Endpoint::builder()
        .method("POST")
        .path("/x")
        .public()
        .output(object(vec![("ok", boolean())]))
        .error(429, object(vec![("error", string())]))
        .rate_limit(RateLimit::new(1, 60, store()))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("429"), "{error}");
    let error = Endpoint::builder()
        .method("GET")
        .path("/events")
        .public()
        .output_sse(SseOutput {
            events: vec![("tick".to_string(), number())],
            error_schema: None,
        })
        .rate_limit(RateLimit::new(1, 60, store()))
        .build(|_, _| HandlerResult::sse(vec![]))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("SSE"), "{error}");
}

#[test]
fn multi_process_transport_refuses_process_scope_stores() {
    let mut router = Router::new();
    router
        .declare_transport(TransportDeclaration::multi_process())
        .unwrap();
    let error = router
        .register(ok_endpoint(
            "/x",
            vec![RateLimit::new(1, 60, Arc::new(MemoryRateLimitStore::new()))],
        ))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("process-scope"), "{error}");
    assert!(error.contains("POST /x"), "{error}");

    // Declaring the transport after registration checks what exists.
    let mut router = Router::new();
    router
        .register(ok_endpoint(
            "/x",
            vec![RateLimit::new(1, 60, Arc::new(MemoryRateLimitStore::new()))],
        ))
        .unwrap();
    assert!(
        router
            .declare_transport(TransportDeclaration::multi_process())
            .is_err()
    );
    router
        .declare_transport(TransportDeclaration::single_process())
        .unwrap();

    // An ip limit rejecting unknown IPs needs the trusted header on
    // a multi-process transport, even with a shared store.
    let mut router = Router::new();
    router
        .declare_transport(TransportDeclaration::multi_process())
        .unwrap();
    let error = router
        .register(ok_endpoint(
            "/x",
            vec![
                RateLimit::new(1, 60, Arc::new(SharedStore::default()))
                    .key(RateLimitKey::Ip)
                    .on_missing_ip(OnMissingIp::Reject),
            ],
        ))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("trusted client IP header"), "{error}");
    router
        .declare_transport(
            TransportDeclaration::multi_process().trusted_client_ip_header("cf-connecting-ip"),
        )
        .unwrap();
    router
        .register(ok_endpoint(
            "/x",
            vec![
                RateLimit::new(1, 60, Arc::new(SharedStore::default()))
                    .key(RateLimitKey::Ip)
                    .on_missing_ip(OnMissingIp::Reject),
            ],
        ))
        .unwrap();
}

struct Session;
impl Requirement for Session {
    fn name(&self) -> &str {
        "session"
    }
    fn provides(&self) -> &[Capability] {
        const { &[Capability::new("session", 1)] }
    }
    fn resolve(&self, _req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        Ok(json!({
            "id": "session-secret-id",
            "data": { "userId": "u1" },
            "setCookies": ["kamski_session=renewed; Path=/", "kamski_csrf=renewed; Path=/"],
        }))
    }
}

fn post(path: &str, body: Value) -> Request {
    Request {
        method: Method::Post,
        path: path.to_string(),
        query: String::new(),
        headers: vec![("content-type".into(), "application/json".into())],
        body: body.to_string().into_bytes(),
    }
}

struct Deny;
impl Requirement for Deny {
    fn name(&self) -> &str {
        "csrf"
    }
    fn provides(&self) -> &[Capability] {
        const { &[Capability::new("csrf", 1)] }
    }
    fn requires(&self) -> &[Capability] {
        const { &[Capability::new("session", 1)] }
    }
    fn resolve(&self, _req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        Err(Response::error(403, "csrf_failed"))
    }
}

fn set_cookies(response: &Response) -> Vec<&str> {
    response
        .headers
        .iter()
        .filter(|(name, _)| name == "set-cookie")
        .map(|(_, value)| value.as_str())
        .collect()
}

#[test]
fn renewal_cookies_attach_to_errors_validation_and_panics() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/guarded")
                .requires(vec![Box::new(Session), Box::new(Deny)])
                .store_scopes(vec![kamski_backend::StoreScopeDeclaration::requirement(
                    "session",
                    "session",
                    kamski_stores::Scope::Shared,
                )])
                .output(object(vec![("ok", boolean())]))
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/work")
                .requires(vec![Box::new(Session)])
                .store_scopes(vec![kamski_backend::StoreScopeDeclaration::requirement(
                    "session",
                    "session",
                    kamski_stores::Scope::Shared,
                )])
                .body(object(vec![("ok", boolean())]))
                .output(object(vec![("ok", boolean())]))
                .error(409, object(vec![("error", string())]))
                .build(|input, _| match input.body["ok"].as_bool() {
                    Some(true) => HandlerResult::error(409, json!({ "error": "taken" })),
                    _ => panic!("handler exploded"),
                })
                .unwrap(),
        )
        .unwrap();
    // A later requirement's refusal still carries the renewal.
    let response = router.dispatch(&post("/guarded", json!({})));
    assert_eq!(response.status, 403);
    assert_eq!(set_cookies(&response).len(), 2);
    // Validation failure, declared error, and handler panic too.
    let response = router.dispatch(&post("/work", json!({})));
    assert_eq!(response.status, 400);
    assert_eq!(set_cookies(&response).len(), 2);
    let response = router.dispatch(&post("/work", json!({ "ok": true })));
    assert_eq!(response.status, 409);
    assert_eq!(set_cookies(&response).len(), 2);
    let response = router.dispatch(&post("/work", json!({ "ok": false })));
    assert_eq!(response.status, 500);
    assert_eq!(set_cookies(&response).len(), 2);
}
