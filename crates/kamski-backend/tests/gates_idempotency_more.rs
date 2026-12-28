use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use kamski_backend::{Endpoint, EndpointIdempotency, HandlerResult, RateLimit, Router, Webhook};
use kamski_core::{Capability, Method, Prior, Request, Requirement, Response};
use kamski_stores::{
    ClaimOutcome, EndpointIdempotencyStore, FixedClock, IdempotencyRecord, MemoryIdempotencyStore,
    MemoryRateLimitStore, Scope, StoreError, StoreResult, StoredResponse,
};
use kamski_validation::{Value, boolean, object, string};
use serde_json::json;

fn post(path: &str, body: Value, key: Option<&str>) -> Request {
    let mut headers = vec![("content-type".to_string(), "application/json".to_string())];
    if let Some(key) = key {
        headers.push(("idempotency-key".to_string(), key.to_string()));
    }
    Request {
        method: Method::Post,
        path: path.to_string(),
        query: String::new(),
        headers,
        body: body.to_string().into_bytes(),
    }
}

#[derive(Clone, Copy, PartialEq)]
enum FailAt {
    Claim,
    Complete,
}

struct FailingIdempotencyStore {
    inner: MemoryIdempotencyStore,
    fail_at: FailAt,
}
impl EndpointIdempotencyStore for FailingIdempotencyStore {
    fn claim(
        &self,
        key: &str,
        fingerprint: &str,
        claim_id: &str,
        retain_pending_ms: u64,
    ) -> StoreResult<ClaimOutcome> {
        if self.fail_at == FailAt::Claim {
            return Err(StoreError::unavailable("claim store is down"));
        }
        self.inner
            .claim(key, fingerprint, claim_id, retain_pending_ms)
    }
    fn complete(
        &self,
        key: &str,
        claim_id: &str,
        response: StoredResponse,
        retain_completed_ms: u64,
    ) -> StoreResult<bool> {
        if self.fail_at == FailAt::Complete {
            return Err(StoreError::unavailable("complete store is down"));
        }
        self.inner
            .complete(key, claim_id, response, retain_completed_ms)
    }
    fn release(&self, key: &str, claim_id: &str) -> StoreResult<bool> {
        self.inner.release(key, claim_id)
    }
    fn peek(&self, key: &str) -> StoreResult<Option<IdempotencyRecord>> {
        self.inner.peek(key)
    }
    fn scope(&self) -> Scope {
        Scope::Shared
    }
}

#[test]
fn claim_failure_refuses_and_complete_failure_still_answers() {
    for fail_at in [FailAt::Claim, FailAt::Complete] {
        let calls = Arc::new(AtomicUsize::new(0));
        let errors = Arc::new(Mutex::new(Vec::new()));
        let mut router = Router::new();
        let sink = errors.clone();
        router.on_error(move |event| sink.lock().unwrap().push(event.kind));
        let handler_calls = calls.clone();
        router
            .register(
                Endpoint::builder()
                    .method("POST")
                    .path("/orders")
                    .public()
                    .output(object(vec![("ok", boolean())]))
                    .idempotency(EndpointIdempotency::new(
                        |_, _| Some("u1".to_string()),
                        Arc::new(FailingIdempotencyStore {
                            inner: MemoryIdempotencyStore::new(),
                            fail_at,
                        }),
                    ))
                    .build(move |_, _| {
                        handler_calls.fetch_add(1, Ordering::SeqCst);
                        HandlerResult::value(json!({ "ok": true }))
                    })
                    .unwrap(),
            )
            .unwrap();
        let response = router.dispatch(&post("/orders", json!({}), Some("k")));
        match fail_at {
            FailAt::Claim => {
                assert_eq!(response.status, 500);
                assert_eq!(calls.load(Ordering::SeqCst), 0);
            }
            FailAt::Complete => {
                assert_eq!(response.status, 200);
                assert_eq!(calls.load(Ordering::SeqCst), 1);
            }
        }
        assert!(errors.lock().unwrap().contains(&"idempotency_store_failed"));
    }
}

#[test]
fn replay_consumes_no_rate_limit_and_denial_holds_no_claim() {
    let clock = Arc::new(FixedClock::new(0));
    let rate_store = Arc::new(MemoryRateLimitStore::with_options(None, clock.clone()).unwrap());
    let calls = Arc::new(AtomicUsize::new(0));
    let mut router = Router::new();
    let handler_calls = calls.clone();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/orders")
                .public()
                .output(object(vec![("ok", boolean())]))
                .rate_limit(RateLimit::new(1, 60, rate_store))
                .idempotency(EndpointIdempotency::new(
                    |_, _| Some("u1".to_string()),
                    Arc::new(MemoryIdempotencyStore::new()),
                ))
                .build(move |_, _| {
                    handler_calls.fetch_add(1, Ordering::SeqCst);
                    HandlerResult::value(json!({ "ok": true }))
                })
                .unwrap(),
        )
        .unwrap();
    assert_eq!(
        router
            .dispatch(&post("/orders", json!({}), Some("k1")))
            .status,
        200
    );
    // Replay does not consume the (now full) limit.
    let replay = router.dispatch(&post("/orders", json!({}), Some("k1")));
    assert_eq!(replay.status, 200);
    assert_eq!(replay.header("idempotency-replayed"), Some("true"));
    // A new key is denied, and the denial is not stored.
    assert_eq!(
        router
            .dispatch(&post("/orders", json!({}), Some("k2")))
            .status,
        429
    );
    clock.advance_ms(61_000);
    assert_eq!(
        router
            .dispatch(&post("/orders", json!({}), Some("k2")))
            .status,
        200
    );
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}

struct SessionCsrf;
impl Requirement for SessionCsrf {
    fn name(&self) -> &str {
        "session"
    }
    fn provides(&self) -> &[Capability] {
        const { &[Capability::new("session", 1), Capability::new("csrf", 1)] }
    }
    fn resolve(&self, _req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        Ok(json!({
            "id": "s1",
            "data": { "userId": "u1" },
            "setCookies": ["kamski_session=renewed; Path=/"],
        }))
    }
}

#[test]
fn openapi_carries_gate_extensions_and_framework_responses() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/orders")
                .requires(vec![Box::new(SessionCsrf)])
                .store_scopes(vec![kamski_backend::StoreScopeDeclaration::requirement(
                    "session",
                    "session",
                    kamski_stores::Scope::Shared,
                )])
                .body(object(vec![("item", string())]))
                .output(object(vec![("ok", boolean())]))
                .rate_limit(RateLimit::new(
                    5,
                    900,
                    Arc::new(MemoryRateLimitStore::new()),
                ))
                .idempotency(EndpointIdempotency::new(
                    |_, resolved| {
                        resolved
                            .get("session")
                            .and_then(|s| s["data"]["userId"].as_str())
                            .map(str::to_string)
                    },
                    Arc::new(MemoryIdempotencyStore::new()),
                ))
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();
    let document = router.openapi("api", "1").unwrap();
    let operation = &document["paths"]["/orders"]["post"];
    assert_eq!(
        operation["x-kamski-idempotency"]["retainPendingMs"],
        json!(60_000)
    );
    assert_eq!(operation["x-kamski-rate-limits"][0]["limit"], json!(5));
    assert_eq!(
        operation["x-kamski-rate-limits"][0]["windowSeconds"],
        json!(900)
    );
    let parameters = operation["parameters"].as_array().unwrap();
    assert!(
        parameters
            .iter()
            .any(|p| { p["name"] == json!("idempotency-key") && p["required"] == json!(true) })
    );
    for status in ["400", "401", "403", "409", "422", "429"] {
        assert!(
            operation["responses"].get(status).is_some(),
            "missing {status}: {}",
            operation["responses"]
        );
    }
    assert!(
        operation["responses"]["429"]["headers"]
            .get("retry-after")
            .is_some()
    );
    // The CSRF scheme names the header the auth requirement reads,
    // and the 403 carries the code it actually answers.
    assert_eq!(
        document["components"]["securitySchemes"]["csrf"]["name"],
        json!("x-csrf-token")
    );
    assert_eq!(
        operation["responses"]["403"]["description"],
        json!("csrf_failed")
    );
}

#[test]
fn idempotency_declaration_errors_name_the_fix() {
    let declaration = || {
        EndpointIdempotency::new(
            |_, _| Some("u1".to_string()),
            Arc::new(MemoryIdempotencyStore::new()),
        )
    };
    let error = Endpoint::builder()
        .method("GET")
        .path("/x")
        .public()
        .output(object(vec![("ok", boolean())]))
        .idempotency(declaration())
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("safe method"), "{error}");
    let error = Endpoint::builder()
        .method("POST")
        .path("/x")
        .public()
        .output_raw(vec!["text/plain"])
        .idempotency(declaration())
        .build(|_, _| HandlerResult::raw("text/plain", b"hi".to_vec()))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("raw output"), "{error}");
    let error = Endpoint::builder()
        .method("POST")
        .path("/x")
        .public()
        .headers(object(vec![("idempotency-key", string())]))
        .output(object(vec![("ok", boolean())]))
        .idempotency(declaration())
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("again"), "{error}");
    let error = Endpoint::builder()
        .method("POST")
        .path("/x")
        .public()
        .body(object(vec![("ok", boolean())]))
        .output(object(vec![("ok", boolean())]))
        .webhook(Webhook::new("application/json", "x-signature", |_| true))
        .idempotency(declaration())
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("webhook"), "{error}");
    // A declared 409 beside idempotency is the framework's status.
    let error = Endpoint::builder()
        .method("POST")
        .path("/x")
        .public()
        .output(object(vec![("ok", boolean())]))
        .error(409, object(vec![("error", string())]))
        .idempotency(declaration())
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("409"), "{error}");
}

#[test]
fn principal_from_resolved_and_cookies_on_gate_responses() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/bookings")
                .requires(vec![Box::new(SessionCsrf)])
                .store_scopes(vec![kamski_backend::StoreScopeDeclaration::requirement(
                    "session",
                    "session",
                    kamski_stores::Scope::Shared,
                )])
                .output(object(vec![("ok", boolean())]))
                .rate_limit(RateLimit::new(1, 60, Arc::new(MemoryRateLimitStore::new())))
                .idempotency(EndpointIdempotency::new(
                    |_, resolved| {
                        resolved
                            .get("session")
                            .and_then(|s| s["data"]["userId"].as_str())
                            .map(str::to_string)
                    },
                    Arc::new(MemoryIdempotencyStore::new()),
                ))
                .build(|_, _| {
                    HandlerResult::with_cookies(
                        json!({ "ok": true }),
                        vec!["receipt=1; Path=/".to_string()],
                    )
                })
                .unwrap(),
        )
        .unwrap();
    let cookies = |response: &Response| -> Vec<String> {
        response
            .headers
            .iter()
            .filter(|(name, _)| name == "set-cookie")
            .map(|(_, value)| value.clone())
            .collect()
    };
    let first = router.dispatch(&post("/bookings", json!({}), Some("k1")));
    assert_eq!(first.status, 200);
    assert_eq!(
        cookies(&first),
        vec!["kamski_session=renewed; Path=/", "receipt=1; Path=/"]
    );
    // Replay carries this request's renewal, never the stored
    // handler cookie.
    let replay = router.dispatch(&post("/bookings", json!({}), Some("k1")));
    assert_eq!(replay.status, 200);
    assert_eq!(cookies(&replay), vec!["kamski_session=renewed; Path=/"]);
    // The rate-limit denial carries the renewal too.
    let denied = router.dispatch(&post("/bookings", json!({}), Some("k2")));
    assert_eq!(denied.status, 429);
    assert_eq!(cookies(&denied), vec!["kamski_session=renewed; Path=/"]);
}
