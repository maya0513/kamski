use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use kamski_backend::{
    DispatchContext, Endpoint, HandlerResult, OnMissingIp, RateCounting, RateLimit, RateLimitKey,
    Router,
};
use kamski_core::{Capability, Method, Prior, Request, Requirement, Response};
use kamski_stores::{
    FixedClock, MemoryRateLimitStore, RateDecision, RateLimitStore, Scope, StoreError, StoreResult,
};
use kamski_validation::{Value, boolean, literal, object};
use serde_json::json;

fn request(method: Method, path: &str) -> Request {
    Request {
        method,
        path: path.to_string(),
        query: String::new(),
        headers: Vec::new(),
        body: Vec::new(),
    }
}

fn post(path: &str, body: Value) -> Request {
    let mut req = request(Method::Post, path);
    req.headers
        .push(("content-type".into(), "application/json".into()));
    req.body = body.to_string().into_bytes();
    req
}

fn body_json(response: &Response) -> Value {
    serde_json::from_slice(&response.body).unwrap()
}

fn memory_store(clock: &Arc<FixedClock>) -> Arc<MemoryRateLimitStore> {
    Arc::new(MemoryRateLimitStore::with_options(None, clock.clone()).unwrap())
}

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

#[test]
fn requests_limit_denies_with_retry_after_and_slides() {
    let clock = Arc::new(FixedClock::new(1_000_000));
    let store = memory_store(&clock);
    let mut router = Router::new();
    router
        .register(ok_endpoint("/login", vec![RateLimit::new(5, 900, store)]))
        .unwrap();
    for _ in 0..5 {
        assert_eq!(router.dispatch(&post("/login", json!({}))).status, 200);
    }
    let denied = router.dispatch(&post("/login", json!({})));
    assert_eq!(denied.status, 429);
    assert_eq!(body_json(&denied), json!({ "error": "rate_limited" }));
    assert_eq!(denied.header("retry-after"), Some("900"));
    // Sliding window: capacity returns as events age out.
    clock.advance_ms(900_000);
    assert_eq!(router.dispatch(&post("/login", json!({}))).status, 200);
}

#[test]
fn every_limit_is_checked_and_retry_after_is_the_longest() {
    let clock = Arc::new(FixedClock::new(0));
    let store = memory_store(&clock);
    let mut router = Router::new();
    router
        .register(ok_endpoint(
            "/x",
            vec![
                RateLimit::new(2, 900, store.clone()),
                RateLimit::new(1, 60, store),
            ],
        ))
        .unwrap();
    assert_eq!(router.dispatch(&post("/x", json!({}))).status, 200);
    // The 60s limit denies; the 900s limit still consumes.
    let denied = router.dispatch(&post("/x", json!({})));
    assert_eq!(denied.status, 429);
    assert_eq!(denied.header("retry-after"), Some("60"));
    clock.advance_ms(61_000);
    // The short window freed, but the long one is full from the
    // denied request's consumption.
    let denied = router.dispatch(&post("/x", json!({})));
    assert_eq!(denied.status, 429);
    assert_eq!(denied.header("retry-after"), Some("839"));
}

#[test]
fn failures_count_declared_errors_only_and_reset_on_success() {
    let clock = Arc::new(FixedClock::new(0));
    let store = memory_store(&clock);
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/login")
                .public()
                .body(object(vec![("ok", boolean())]))
                .output(object(vec![("ok", boolean())]))
                .error(401, object(vec![("error", literal(json!("invalid")))]))
                .rate_limit(
                    RateLimit::new(2, 900, store)
                        .counting(RateCounting::Failures)
                        .reset_on_success(true),
                )
                .build(|input, _| {
                    if input.body["ok"] == json!(true) {
                        HandlerResult::value(json!({ "ok": true }))
                    } else {
                        HandlerResult::error(401, json!({ "error": "invalid" }))
                    }
                })
                .unwrap(),
        )
        .unwrap();
    // Validation failure does not count.
    assert_eq!(router.dispatch(&post("/login", json!({}))).status, 400);
    assert_eq!(
        router
            .dispatch(&post("/login", json!({ "ok": false })))
            .status,
        401
    );
    // Success clears the bucket.
    assert_eq!(
        router
            .dispatch(&post("/login", json!({ "ok": true })))
            .status,
        200
    );
    assert_eq!(
        router
            .dispatch(&post("/login", json!({ "ok": false })))
            .status,
        401
    );
    assert_eq!(
        router
            .dispatch(&post("/login", json!({ "ok": false })))
            .status,
        401
    );
    // Two failures recorded: even a would-be success is denied, and
    // the gate denial itself records nothing.
    let denied = router.dispatch(&post("/login", json!({ "ok": true })));
    assert_eq!(denied.status, 429);
    assert!(denied.header("retry-after").is_some());
}

#[test]
fn ip_key_missing_ip_policies_and_ipv6_bucket() {
    let clock = Arc::new(FixedClock::new(0));
    let store = memory_store(&clock);
    let mut router = Router::new();
    router
        .register(ok_endpoint(
            "/reject",
            vec![
                RateLimit::new(1, 60, store.clone())
                    .key(RateLimitKey::Ip)
                    .on_missing_ip(OnMissingIp::Reject),
            ],
        ))
        .unwrap();
    router
        .register(ok_endpoint(
            "/shared",
            vec![
                RateLimit::new(1, 60, store)
                    .key(RateLimitKey::Ip)
                    .on_missing_ip(OnMissingIp::Shared),
            ],
        ))
        .unwrap();
    // Unknown IP: reject refuses, shared counts in one bucket.
    assert_eq!(router.dispatch(&post("/reject", json!({}))).status, 429);
    assert_eq!(router.dispatch(&post("/shared", json!({}))).status, 200);
    assert_eq!(router.dispatch(&post("/shared", json!({}))).status, 429);
    // IPv6 addresses in one /64 share a bucket; another /64 does not.
    let ctx = |ip: &str| DispatchContext::new().with_client_ip(ip).unwrap();
    let req = post("/reject", json!({}));
    assert_eq!(
        router
            .dispatch_with_context(&req, &ctx("2001:db8:1:2::1"))
            .status,
        200
    );
    assert_eq!(
        router
            .dispatch_with_context(&req, &ctx("2001:db8:1:2:ffff::9"))
            .status,
        429
    );
    assert_eq!(
        router
            .dispatch_with_context(&req, &ctx("2001:db8:1:3::1"))
            .status,
        200
    );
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

#[derive(Default)]
struct RecordingStore {
    inner: MemoryRateLimitStore,
    keys: Mutex<Vec<String>>,
}
impl RateLimitStore for RecordingStore {
    fn consume(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision> {
        self.keys.lock().unwrap().push(key.to_string());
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
fn session_key_is_hashed_and_renewal_cookies_attach() {
    let store = Arc::new(RecordingStore::default());
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/bookings")
                .requires(vec![Box::new(Session)])
                .store_scopes(vec![kamski_backend::StoreScopeDeclaration::requirement(
                    "session",
                    "session",
                    kamski_stores::Scope::Shared,
                )])
                .output(object(vec![("ok", boolean())]))
                .rate_limit(RateLimit::new(5, 60, store.clone()).key(RateLimitKey::Session))
                .build(|_, _| {
                    HandlerResult::with_cookies(
                        json!({ "ok": true }),
                        vec!["kamski_session=; Max-Age=0".to_string()],
                    )
                })
                .unwrap(),
        )
        .unwrap();
    let response = router.dispatch(&post("/bookings", json!({})));
    assert_eq!(response.status, 200);
    let cookies: Vec<&str> = response
        .headers
        .iter()
        .filter(|(name, _)| name == "set-cookie")
        .map(|(_, value)| value.as_str())
        .collect();
    // Renewal first, the handler's clearing cookie after it.
    assert_eq!(
        cookies,
        vec![
            "kamski_session=renewed; Path=/",
            "kamski_csrf=renewed; Path=/",
            "kamski_session=; Max-Age=0",
        ]
    );
    let keys = store.keys.lock().unwrap();
    assert_eq!(keys.len(), 1);
    assert!(
        !keys[0].contains("session-secret-id"),
        "session id must not be stored: {}",
        keys[0]
    );
}

struct FailingStore;
impl RateLimitStore for FailingStore {
    fn consume(&self, _key: &str, _limit: u64, _window_ms: u64) -> StoreResult<RateDecision> {
        Err(StoreError::unavailable("rate store is down"))
    }
    fn peek(&self, _key: &str, _limit: u64, _window_ms: u64) -> StoreResult<RateDecision> {
        Err(StoreError::unavailable("rate store is down"))
    }
    fn record(&self, _key: &str, _limit: u64, _window_ms: u64) -> StoreResult<RateDecision> {
        Err(StoreError::unavailable("rate store is down"))
    }
    fn reset(&self, _key: &str) -> StoreResult<()> {
        Err(StoreError::unavailable("rate store is down"))
    }
    fn scope(&self) -> Scope {
        Scope::Shared
    }
}

#[test]
fn key_and_store_contract_failures_answer_500_without_the_handler() {
    let calls = Arc::new(AtomicUsize::new(0));
    let handler_calls = calls.clone();
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/custom")
                .public()
                .output(object(vec![("ok", boolean())]))
                .rate_limit(
                    RateLimit::new(5, 60, Arc::new(MemoryRateLimitStore::new()))
                        .key(RateLimitKey::custom(|_| None)),
                )
                .build(move |_, _| {
                    handler_calls.fetch_add(1, Ordering::SeqCst);
                    HandlerResult::value(json!({ "ok": true }))
                })
                .unwrap(),
        )
        .unwrap();
    router
        .register(ok_endpoint(
            "/down",
            vec![RateLimit::new(5, 60, Arc::new(FailingStore))],
        ))
        .unwrap();
    assert_eq!(router.dispatch(&post("/custom", json!({}))).status, 500);
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    assert_eq!(router.dispatch(&post("/down", json!({}))).status, 500);
}
