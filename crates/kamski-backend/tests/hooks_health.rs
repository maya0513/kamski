use std::sync::{Arc, Mutex};

use kamski_backend::{
    DispatchContext, Endpoint, HandlerResult, Health, MemorySink, ObservabilitySink, Router,
    client_ip_bucket, normalize_client_ip,
};
use kamski_core::{Method, Request, Response};
use kamski_validation::{Value, object, string};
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
fn request_id_client_ip_hooks_and_health() {
    assert_eq!(
        normalize_client_ip("[::ffff:192.0.2.1]").unwrap(),
        "192.0.2.1"
    );
    assert_eq!(
        normalize_client_ip("2001:db8::1%eth0").unwrap(),
        "2001:db8::1"
    );
    assert!(normalize_client_ip("not-an-ip").is_err());
    assert_eq!(
        client_ip_bucket("2001:db8:1:2:3:4:5:6"),
        "2001:db8:1:2::/64"
    );

    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::new(MemorySink::new());
    let mut router = Router::new();
    router.observability(sink.clone());
    let seen_hook = seen.clone();
    router.on_request(move |snapshot| {
        seen_hook.lock().unwrap().push((
            snapshot.headers.clone(),
            snapshot.query.clone(),
            snapshot.client_ip.clone(),
        ));
    });
    router
        .health(
            Health::new("/health/live", "/health/ready")
                .check("db", || true)
                .check("cache", || false),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/who")
                .public()
                .output(object(vec![("ip", string()), ("requestId", string())]))
                .build(|input, _| {
                    HandlerResult::value(json!({
                        "ip": input.client_ip.clone().unwrap_or_default(),
                        "requestId": input.request_id,
                    }))
                })
                .unwrap(),
        )
        .unwrap();

    let mut ctx = DispatchContext::new();
    ctx.set_client_ip("203.0.113.9").unwrap();
    let mut req = request(Method::Get, "/who");
    req.query = "token=secret&x=1".to_string();
    req.headers = vec![
        ("authorization".into(), "Bearer secret".into()),
        ("x-request-id".into(), "incoming-1".into()),
        ("x-forwarded-for".into(), "198.51.100.1".into()),
    ];
    let response = router.dispatch_with_context(&req, &ctx);
    assert_eq!(
        body_json(&response),
        json!({ "ip": "203.0.113.9", "requestId": "incoming-1" })
    );
    assert_eq!(response.header("x-request-id"), Some("incoming-1"));
    let seen = seen.lock().unwrap();
    assert_eq!(seen[0].0[0].1, "***");
    assert_eq!(seen[0].1, "token=***&x=1");
    assert_eq!(seen[0].2.as_deref(), Some("203.0.113.9"));
    drop(seen);
    assert!(!sink.events().is_empty());

    // Health: liveness ignores checks, readiness reports failures
    // without messages, shutdown drops readiness only.
    assert_eq!(
        router
            .dispatch(&request(Method::Get, "/health/live"))
            .status,
        200
    );
    let response = router.dispatch(&request(Method::Get, "/health/ready"));
    assert_eq!(response.status, 503);
    assert_eq!(body_json(&response)["checks"]["cache"], json!("failed"));
    router.begin_shutdown();
    assert_eq!(
        router
            .dispatch(&request(Method::Get, "/health/live"))
            .status,
        200
    );

    // Fallthrough: unknown path is None, wrong method is a 404.
    assert!(
        router
            .dispatch_fallthrough(&request(Method::Get, "/nope"), &ctx)
            .is_none()
    );
    let response = router
        .dispatch_fallthrough(&request(Method::Post, "/who"), &ctx)
        .unwrap();
    assert_eq!(response.status, 404);
    sink.log("info", "x", "r");
}
