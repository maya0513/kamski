use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use kamski_backend::{
    CatchUp, Cors, CsvColumn, CsvOutput, Endpoint, EnqueueOptions, HandlerResult, JobDecl, Jobs,
    MemoryQueue, MemoryQueueBounds, Router, Schedule, SseOutput, Webhook,
};
use kamski_core::{Method, Request, Response};
use kamski_validation::{Value, boolean, coerce_number, null, number, object, string};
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

fn body_json(response: &Response) -> Value {
    serde_json::from_slice(&response.body).unwrap()
}

#[test]
fn wildcard_cors_and_explicit_options() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/open")
                .public()
                .output(object(vec![("ok", boolean())]))
                .cors(Cors::new(vec!["*"]))
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("OPTIONS")
                .path("/open")
                .public()
                .output_no_content()
                .build(|_, _| HandlerResult::no_content())
                .unwrap(),
        )
        .unwrap();
    let mut req = request(Method::Get, "/open");
    req.headers = vec![
        ("origin".into(), "https://anywhere.example".into()),
        ("host".into(), "api.example".into()),
    ];
    let response = router.dispatch(&req);
    assert_eq!(response.header("access-control-allow-origin"), Some("*"));

    // Actual OPTIONS (no preflight headers) reaches the endpoint.
    let response = router.dispatch(&request(Method::Options, "/open"));
    assert_eq!(response.status, 204);
    assert!(response.header("access-control-allow-origin").is_none());

    // Preflight to a path with no cors declaration is refused.
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/plain")
                .public()
                .output(object(vec![("ok", boolean())]))
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();
    let mut req = request(Method::Options, "/plain");
    req.headers = vec![
        ("origin".into(), "https://partner.example".into()),
        ("access-control-request-method".into(), "GET".into()),
    ];
    assert_eq!(router.dispatch(&req).status, 403);
}

#[test]
fn webhook_verify_panic_is_uniform_and_reported() {
    let errors = Arc::new(Mutex::new(Vec::new()));
    let mut router = Router::new();
    let sink = errors.clone();
    router.on_error(move |event| sink.lock().unwrap().push(event.kind));
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/hooks/x")
                .public()
                .body(object(vec![]))
                .output(object(vec![("ok", boolean())]))
                .webhook(Webhook::new("application/json", "x-signature", |_| {
                    panic!("secret store down")
                }))
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();
    let mut req = request(Method::Post, "/hooks/x");
    req.headers = vec![
        ("content-type".into(), "application/json".into()),
        ("x-signature".into(), "sig".into()),
    ];
    req.body = b"{}".to_vec();
    let response = router.dispatch(&req);
    assert_eq!(response.status, 400);
    assert_eq!(
        body_json(&response),
        json!({ "error": "webhook_signature_invalid" })
    );
    assert_eq!(errors.lock().unwrap().as_slice(), ["webhook_verify_panic"]);
}

#[test]
fn output_declaration_errors() {
    let sse_post = Endpoint::builder()
        .method("POST")
        .path("/events")
        .public()
        .output_sse(SseOutput {
            events: vec![("tick".to_string(), number())],
            error_schema: None,
        })
        .build(|_, _| HandlerResult::sse(vec![]));
    assert!(sse_post.is_err());

    let sse_error_event = Endpoint::builder()
        .method("GET")
        .path("/events")
        .public()
        .output_sse(SseOutput {
            events: vec![("error".to_string(), number())],
            error_schema: None,
        })
        .build(|_, _| HandlerResult::sse(vec![]));
    assert!(sse_error_event.is_err());

    let sse_coerce = Endpoint::builder()
        .method("GET")
        .path("/events")
        .public()
        .output_sse(SseOutput {
            events: vec![("tick".to_string(), coerce_number())],
            error_schema: None,
        })
        .build(|_, _| HandlerResult::sse(vec![]));
    assert!(sse_coerce.is_err());

    // CSV with no rows is the header line only; @-cells are defused.
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/csv")
                .public()
                .output_csv(CsvOutput {
                    columns: vec![CsvColumn::field("note")],
                    filename: "notes.csv".to_string(),
                })
                .build(|_, _| HandlerResult::csv(vec![json!({ "note": "@SUM(A1)" })]))
                .unwrap(),
        )
        .unwrap();
    let response = router.dispatch(&request(Method::Get, "/csv"));
    assert_eq!(
        String::from_utf8(response.body).unwrap(),
        "note\n'@SUM(A1)\n"
    );
}

#[test]
fn dead_letter_retention_bounds_and_catch_up() {
    let jobs = Jobs::declare(
        vec![JobDecl::new("fail", null(), |_, _| Err("no".to_string()))],
        vec![
            Schedule::new("fail", "0 * * * *", json!(null))
                .id("hourly")
                .time_zone("UTC")
                .catch_up(CatchUp::Latest),
        ],
    )
    .unwrap();
    assert_eq!(
        jobs.catch_up_occurrences("hourly", 0, 3 * 3600 + 60),
        vec![3 * 3600]
    );
    let queue = MemoryQueue::new(
        jobs,
        MemoryQueueBounds {
            concurrency: 1,
            max_pending: 1,
            dead_letter_retain_ms: 60000,
        },
    )
    .unwrap();
    queue
        .enqueue("fail", json!(null), EnqueueOptions::default(), 0)
        .unwrap();
    // maxPending bound.
    assert!(
        queue
            .enqueue("fail", json!(null), EnqueueOptions::default(), 0)
            .is_err()
    );
    // Delay beyond the memory policy.
    let delayed = EnqueueOptions {
        delay_ms: 2147483648,
        idempotency_key: None,
        correlation_id: None,
    };
    assert!(queue.enqueue("fail", json!(null), delayed, 0).is_err());

    queue.drain(0);
    let letters = queue.dead_letters(0);
    assert_eq!(letters.len(), 1);
    assert_eq!(letters[0].error_name, "no");
    assert_eq!(letters[0].attempts, 1);
    // Retention expiry prunes the body.
    assert!(queue.dead_letters(60000).is_empty());
}

#[test]
fn handler_and_hook_panics_are_contained() {
    let calls = Arc::new(AtomicUsize::new(0));
    let mut router = Router::new();
    router.on_request(|_| panic!("hook down"));
    router.on_response(|_, _| panic!("hook down"));
    let calls_job = calls.clone();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/ok")
                .public()
                .output(object(vec![("ok", boolean())]))
                .build(move |_, _| {
                    calls_job.fetch_add(1, Ordering::SeqCst);
                    HandlerResult::value(json!({ "ok": true }))
                })
                .unwrap(),
        )
        .unwrap();
    let response = router.dispatch(&request(Method::Get, "/ok"));
    assert_eq!(response.status, 200);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert!(response.header("x-request-id").is_some());

    // An invalid incoming request id is replaced, not echoed.
    let mut req = request(Method::Get, "/ok");
    req.headers
        .push(("x-request-id".into(), "has space".into()));
    let response = router.dispatch(&req);
    assert_ne!(response.header("x-request-id"), Some("has space"));
    let _ = string();
}
