use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use kamski_backend::{Endpoint, EndpointIdempotency, HandlerResult, Router};
use kamski_core::{Method, Request, Response};
use kamski_stores::MemoryIdempotencyStore;
use kamski_validation::{Value, boolean, literal, number, object, string};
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

fn body_json(response: &Response) -> Value {
    serde_json::from_slice(&response.body).unwrap()
}

#[test]
fn key_errors_and_replay() {
    let calls = Arc::new(AtomicUsize::new(0));
    let mut router = Router::new();
    let handler_calls = calls.clone();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/orders")
                .public()
                .body(object(vec![
                    ("user", string()),
                    ("item", string()),
                    ("count", number()),
                ]))
                .output(object(vec![("order", number())]))
                .idempotency(EndpointIdempotency::new(
                    |input, _| input.body["user"].as_str().map(str::to_string),
                    Arc::new(MemoryIdempotencyStore::new()),
                ))
                .build(move |_, _| {
                    let n = handler_calls.fetch_add(1, Ordering::SeqCst) + 1;
                    HandlerResult::with_cookies(
                        json!({ "order": n }),
                        vec!["receipt=1; Path=/".to_string()],
                    )
                })
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/plain")
                .public()
                .output(object(vec![("ok", boolean())]))
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();

    let body = json!({ "user": "u1", "item": "book", "count": 1 });
    let response = router.dispatch(&post("/orders", body.clone(), None));
    assert_eq!(response.status, 400);
    assert_eq!(
        body_json(&response),
        json!({ "error": "idempotency_key_required" })
    );
    for bad in ["x".repeat(513), "has space".to_string(), String::new()] {
        let response = router.dispatch(&post("/orders", body.clone(), Some(&bad)));
        assert_eq!(response.status, 400);
        assert_eq!(
            body_json(&response),
            json!({ "error": "idempotency_key_invalid" })
        );
    }
    let response = router.dispatch(&post("/plain", json!({}), Some("k1")));
    assert_eq!(response.status, 400);
    assert_eq!(
        body_json(&response),
        json!({ "error": "idempotency_key_not_declared" })
    );

    let first = router.dispatch(&post("/orders", body.clone(), Some("k1")));
    assert_eq!(first.status, 200);
    assert_eq!(body_json(&first), json!({ "order": 1 }));
    assert!(first.header("idempotency-replayed").is_none());
    assert!(first.headers.iter().any(|(n, _)| n == "set-cookie"));

    // Same key, same validated input (1.0 is the same number):
    // replay, handler not run again, set-cookie not replayed.
    let replay = router.dispatch(&post(
        "/orders",
        json!({ "user": "u1", "item": "book", "count": 1.0 }),
        Some("k1"),
    ));
    assert_eq!(replay.status, 200);
    assert_eq!(body_json(&replay), json!({ "order": 1 }));
    assert_eq!(replay.header("idempotency-replayed"), Some("true"));
    assert!(!replay.headers.iter().any(|(n, _)| n == "set-cookie"));
    assert_eq!(calls.load(Ordering::SeqCst), 1);

    // Same key, different input: 422. Same key, another principal:
    // a different operation.
    let reused = router.dispatch(&post(
        "/orders",
        json!({ "user": "u1", "item": "pen", "count": 1 }),
        Some("k1"),
    ));
    assert_eq!(reused.status, 422);
    assert_eq!(
        body_json(&reused),
        json!({ "error": "idempotency_key_reused" })
    );
    let other = router.dispatch(&post(
        "/orders",
        json!({ "user": "u2", "item": "pen", "count": 1 }),
        Some("k1"),
    ));
    assert_eq!(other.status, 200);
    assert_eq!(body_json(&other), json!({ "order": 2 }));
}

#[test]
fn declared_error_and_no_content_replay() {
    let calls = Arc::new(AtomicUsize::new(0));
    let mut router = Router::new();
    let handler_calls = calls.clone();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/pay")
                .public()
                .body(object(vec![("ok", boolean())]))
                .output(object(vec![("ok", boolean())]))
                .error(402, object(vec![("error", literal(json!("declined")))]))
                .idempotency(EndpointIdempotency::new(
                    |_, _| Some("u1".to_string()),
                    Arc::new(MemoryIdempotencyStore::new()),
                ))
                .build(move |input, _| {
                    handler_calls.fetch_add(1, Ordering::SeqCst);
                    if input.body["ok"] == json!(true) {
                        HandlerResult::value(json!({ "ok": true }))
                    } else {
                        HandlerResult::error(402, json!({ "error": "declined" }))
                    }
                })
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("DELETE")
                .path("/thing")
                .public()
                .output_no_content()
                .idempotency(EndpointIdempotency::new(
                    |_, _| Some("u1".to_string()),
                    Arc::new(MemoryIdempotencyStore::new()),
                ))
                .build(|_, _| HandlerResult::no_content())
                .unwrap(),
        )
        .unwrap();

    let first = router.dispatch(&post("/pay", json!({ "ok": false }), Some("k")));
    assert_eq!(first.status, 402);
    let replay = router.dispatch(&post("/pay", json!({ "ok": false }), Some("k")));
    assert_eq!(replay.status, 402);
    assert_eq!(replay.header("idempotency-replayed"), Some("true"));
    assert_eq!(calls.load(Ordering::SeqCst), 1);

    let delete = |key: &str| Request {
        method: Method::Delete,
        path: "/thing".to_string(),
        query: String::new(),
        headers: vec![("idempotency-key".to_string(), key.to_string())],
        body: Vec::new(),
    };
    assert_eq!(router.dispatch(&delete("k")).status, 204);
    let replay = router.dispatch(&delete("k"));
    assert_eq!(replay.status, 204);
    assert_eq!(replay.header("idempotency-replayed"), Some("true"));
}

#[test]
fn handler_failure_releases_and_retain_zero_reexecutes() {
    let fail = Arc::new(AtomicBool::new(true));
    let calls = Arc::new(AtomicUsize::new(0));
    let mut router = Router::new();
    let (handler_fail, handler_calls) = (fail.clone(), calls.clone());
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/flaky")
                .public()
                .output(object(vec![("ok", boolean())]))
                .idempotency(EndpointIdempotency::new(
                    |_, _| Some("u1".to_string()),
                    Arc::new(MemoryIdempotencyStore::new()),
                ))
                .build(move |_, _| {
                    handler_calls.fetch_add(1, Ordering::SeqCst);
                    if handler_fail.load(Ordering::SeqCst) {
                        panic!("boom");
                    }
                    HandlerResult::value(json!({ "ok": true }))
                })
                .unwrap(),
        )
        .unwrap();
    assert_eq!(
        router
            .dispatch(&post("/flaky", json!({}), Some("k")))
            .status,
        500
    );
    fail.store(false, Ordering::SeqCst);
    assert_eq!(
        router
            .dispatch(&post("/flaky", json!({}), Some("k")))
            .status,
        200
    );
    assert_eq!(calls.load(Ordering::SeqCst), 2);

    // retainCompletedMs 0: concurrent guard only, repeat executes.
    let mut router = Router::new();
    let handler_calls = calls.clone();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/guard")
                .public()
                .output(object(vec![("ok", boolean())]))
                .idempotency(
                    EndpointIdempotency::new(
                        |_, _| Some("u1".to_string()),
                        Arc::new(MemoryIdempotencyStore::new()),
                    )
                    .retain_completed_ms(0),
                )
                .build(move |_, _| {
                    handler_calls.fetch_add(1, Ordering::SeqCst);
                    HandlerResult::value(json!({ "ok": true }))
                })
                .unwrap(),
        )
        .unwrap();
    let before = calls.load(Ordering::SeqCst);
    assert_eq!(
        router
            .dispatch(&post("/guard", json!({}), Some("k")))
            .status,
        200
    );
    let repeat = router.dispatch(&post("/guard", json!({}), Some("k")));
    assert_eq!(repeat.status, 200);
    assert!(repeat.header("idempotency-replayed").is_none());
    assert_eq!(calls.load(Ordering::SeqCst), before + 2);
}

#[test]
fn oversized_response_is_returned_but_not_stored() {
    let calls = Arc::new(AtomicUsize::new(0));
    let mut router = Router::new();
    let handler_calls = calls.clone();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/big")
                .public()
                .output(object(vec![("text", string())]))
                .idempotency(
                    EndpointIdempotency::new(
                        |_, _| Some("u1".to_string()),
                        Arc::new(MemoryIdempotencyStore::new()),
                    )
                    .max_stored_response_bytes(16),
                )
                .build(move |_, _| {
                    handler_calls.fetch_add(1, Ordering::SeqCst);
                    HandlerResult::value(json!({ "text": "x".repeat(100) }))
                })
                .unwrap(),
        )
        .unwrap();
    assert_eq!(
        router.dispatch(&post("/big", json!({}), Some("k"))).status,
        200
    );
    let repeat = router.dispatch(&post("/big", json!({}), Some("k")));
    assert_eq!(repeat.status, 200);
    assert!(repeat.header("idempotency-replayed").is_none());
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}

#[test]
fn in_progress_duplicate_answers_409() {
    let slot: Arc<OnceLock<Arc<Router>>> = Arc::new(OnceLock::new());
    let inner_status = Arc::new(Mutex::new(0u16));
    let mut router = Router::new();
    let (handler_slot, handler_status) = (slot.clone(), inner_status.clone());
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/slow")
                .public()
                .output(object(vec![("ok", boolean())]))
                .idempotency(EndpointIdempotency::new(
                    |_, _| Some("u1".to_string()),
                    Arc::new(MemoryIdempotencyStore::new()),
                ))
                .build(move |_, _| {
                    if let Some(router) = handler_slot.get() {
                        let inner = router.dispatch(&post("/slow", json!({}), Some("k")));
                        *handler_status.lock().unwrap() = inner.status;
                    }
                    HandlerResult::value(json!({ "ok": true }))
                })
                .unwrap(),
        )
        .unwrap();
    let router = Arc::new(router);
    assert!(slot.set(router.clone()).is_ok());
    assert_eq!(
        router.dispatch(&post("/slow", json!({}), Some("k"))).status,
        200
    );
    assert_eq!(*inner_status.lock().unwrap(), 409);
}
