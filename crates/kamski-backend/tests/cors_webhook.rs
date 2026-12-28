use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use kamski_backend::{Cors, Endpoint, HandlerResult, ResponseHeader, Router, Webhook};
use kamski_core::{Capability, Method, Prior, Request, Requirement, Response};
use kamski_validation::{Value, boolean, coerce_number, number, object, string};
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

struct CapabilityStub {
    name: &'static str,
    provides: [Capability; 1],
}

impl Requirement for CapabilityStub {
    fn name(&self) -> &str {
        self.name
    }
    fn provides(&self) -> &[Capability] {
        &self.provides
    }
    fn resolve(&self, _req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        Ok(json!({}))
    }
}

fn cors_router(calls: Arc<AtomicUsize>) -> Router {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/items")
                .public()
                .headers(object(vec![("x-tenant", string())]))
                .output(object(vec![("ok", boolean())]))
                .response_header(ResponseHeader::required("etag", string()))
                .cors(
                    Cors::new(vec!["https://partner.example"])
                        .expose_headers(vec!["etag", "x-request-id"])
                        .max_age(600),
                )
                .build(move |_, _| {
                    calls.fetch_add(1, Ordering::SeqCst);
                    HandlerResult::with_headers(
                        json!({ "ok": true }),
                        vec![("etag".into(), "\"v1\"".into())],
                    )
                })
                .unwrap(),
        )
        .unwrap();
    router
}

#[test]
fn cors_preflight_and_actual_requests() {
    let calls = Arc::new(AtomicUsize::new(0));
    let router = cors_router(calls.clone());

    let mut req = request(Method::Options, "/items");
    req.headers = vec![
        ("origin".into(), "https://partner.example".into()),
        ("access-control-request-method".into(), "GET".into()),
        (
            "access-control-request-headers".into(),
            "x-tenant, content-type".into(),
        ),
    ];
    let response = router.dispatch(&req);
    assert_eq!(response.status, 204);
    assert_eq!(
        response.header("access-control-allow-origin"),
        Some("https://partner.example")
    );
    assert_eq!(response.header("access-control-allow-methods"), Some("GET"));
    assert_eq!(
        response.header("access-control-allow-headers"),
        Some("x-tenant")
    );
    assert_eq!(response.header("access-control-max-age"), Some("600"));
    assert_eq!(
        response.header("vary"),
        Some("Origin, Access-Control-Request-Method, Access-Control-Request-Headers")
    );
    assert_eq!(calls.load(Ordering::SeqCst), 0, "preflight runs no handler");

    // Undeclared origin and undeclared header preflights are refused.
    let mut req = request(Method::Options, "/items");
    req.headers = vec![
        ("origin".into(), "https://evil.example".into()),
        ("access-control-request-method".into(), "GET".into()),
    ];
    let response = router.dispatch(&req);
    assert_eq!(response.status, 403);
    assert_eq!(body_json(&response), json!({ "error": "cors_forbidden" }));
    assert!(response.header("access-control-allow-origin").is_none());

    // Actual request from the declared origin carries CORS headers.
    let mut req = request(Method::Get, "/items");
    req.headers = vec![
        ("origin".into(), "https://partner.example".into()),
        ("x-tenant".into(), "t1".into()),
    ];
    let response = router.dispatch(&req);
    assert_eq!(response.status, 200);
    assert_eq!(
        response.header("access-control-allow-origin"),
        Some("https://partner.example")
    );
    assert_eq!(
        response.header("access-control-expose-headers"),
        Some("etag, x-request-id")
    );
    assert_eq!(response.header("vary"), Some("Origin"));

    // Undeclared cross-origin actual request never reaches the handler.
    let before = calls.load(Ordering::SeqCst);
    let mut req = request(Method::Get, "/items");
    req.headers = vec![
        ("origin".into(), "https://evil.example".into()),
        ("x-tenant".into(), "t1".into()),
    ];
    assert_eq!(router.dispatch(&req).status, 403);
    assert_eq!(calls.load(Ordering::SeqCst), before);

    // No Origin: ordinary request, no CORS headers.
    let mut req = request(Method::Get, "/items");
    req.headers = vec![("x-tenant".into(), "t1".into())];
    let response = router.dispatch(&req);
    assert_eq!(response.status, 200);
    assert!(response.header("access-control-allow-origin").is_none());
}

#[test]
fn cors_declaration_errors() {
    let wildcard_credentials = Endpoint::builder()
        .method("GET")
        .path("/x")
        .public()
        .output(object(vec![("ok", boolean())]))
        .cors(Cors::new(vec!["*"]).credentials(true))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(wildcard_credentials.is_err());

    let path_origin = Endpoint::builder()
        .method("GET")
        .path("/x")
        .public()
        .output(object(vec![("ok", boolean())]))
        .cors(Cors::new(vec!["https://partner.example/app"]))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(path_origin.is_err());

    let csrf = Endpoint::builder()
        .method("POST")
        .path("/x")
        .requires(vec![Box::new(CapabilityStub {
            name: "csrf",
            provides: [Capability::new("csrf", 1)],
        })])
        .output(object(vec![("ok", boolean())]))
        .cors(Cors::new(vec!["https://partner.example"]).credentials(true))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(csrf.is_err());

    let session_no_credentials = Endpoint::builder()
        .method("GET")
        .path("/x")
        .requires(vec![Box::new(CapabilityStub {
            name: "session",
            provides: [Capability::new("session", 1)],
        })])
        .store_scopes(vec![kamski_backend::StoreScopeDeclaration::requirement(
            "session",
            "session",
            kamski_stores::Scope::Shared,
        )])
        .output(object(vec![("ok", boolean())]))
        .cors(Cors::new(vec!["https://partner.example"]))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(session_no_credentials.is_err());

    let session_credentials = Endpoint::builder()
        .method("GET")
        .path("/x")
        .requires(vec![Box::new(CapabilityStub {
            name: "session",
            provides: [Capability::new("session", 1)],
        })])
        .store_scopes(vec![kamski_backend::StoreScopeDeclaration::requirement(
            "session",
            "session",
            kamski_stores::Scope::Shared,
        )])
        .output(object(vec![("ok", boolean())]))
        .cors(Cors::new(vec!["https://partner.example"]).credentials(true))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(session_credentials.is_ok());
}

fn webhook_router(calls: Arc<AtomicUsize>, errors: Arc<Mutex<Vec<&'static str>>>) -> Router {
    let mut router = Router::new();
    let sink = errors.clone();
    router.on_error(move |event| sink.lock().unwrap().push(event.kind));
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/hooks/payment")
                .public()
                .body(object(vec![("amount", number())]))
                .output(object(vec![("ok", boolean())]))
                .webhook(Webhook::new("application/json", "x-signature", |verify| {
                    verify.signature == "good" && !verify.raw_body.is_empty()
                }))
                .build(move |_, _| {
                    calls.fetch_add(1, Ordering::SeqCst);
                    HandlerResult::value(json!({ "ok": true }))
                })
                .unwrap(),
        )
        .unwrap();
    router
}

#[test]
fn webhook_order_and_uniform_refusal() {
    let calls = Arc::new(AtomicUsize::new(0));
    let errors = Arc::new(Mutex::new(Vec::new()));
    let router = webhook_router(calls.clone(), errors);

    let mut req = request(Method::Post, "/hooks/payment");
    req.headers = vec![("content-type".into(), "application/json".into())];
    req.body = br#"{"amount": 3}"#.to_vec();
    let response = router.dispatch(&req);
    assert_eq!(response.status, 400);
    assert_eq!(
        body_json(&response),
        json!({ "error": "webhook_signature_invalid" })
    );

    req.headers.push(("x-signature".into(), "bad".into()));
    assert_eq!(router.dispatch(&req).status, 400);
    assert_eq!(calls.load(Ordering::SeqCst), 0);

    // Media type is checked only after a valid signature.
    let mut req = request(Method::Post, "/hooks/payment");
    req.headers = vec![
        ("content-type".into(), "text/plain".into()),
        ("x-signature".into(), "good".into()),
    ];
    req.body = br#"{"amount": 3}"#.to_vec();
    assert_eq!(router.dispatch(&req).status, 415);

    let mut req = request(Method::Post, "/hooks/payment");
    req.headers = vec![
        ("content-type".into(), "application/json".into()),
        ("x-signature".into(), "good".into()),
    ];
    req.body = br#"{"amount": 3}"#.to_vec();
    assert_eq!(router.dispatch(&req).status, 200);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[test]
fn webhook_form_body_and_declaration_errors() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/hooks/form")
                .public()
                .body(object(vec![
                    ("amount", coerce_number()),
                    ("tag", kamski_validation::array(string())),
                ]))
                .output(object(vec![("amount", number())]))
                .webhook(Webhook::new(
                    "application/x-www-form-urlencoded",
                    "x-signature",
                    |verify| verify.signature == "good",
                ))
                .build(|input, _| HandlerResult::value(json!({ "amount": input.body["amount"] })))
                .unwrap(),
        )
        .unwrap();
    let mut req = request(Method::Post, "/hooks/form");
    req.headers = vec![
        (
            "content-type".into(),
            "application/x-www-form-urlencoded".into(),
        ),
        ("x-signature".into(), "good".into()),
    ];
    req.body = b"amount=2.5&tag=a&tag=b".to_vec();
    let response = router.dispatch(&req);
    assert_eq!(body_json(&response), json!({ "amount": 2.5 }));

    let safe_method = Endpoint::builder()
        .method("GET")
        .path("/hooks/x")
        .public()
        .body(object(vec![]))
        .output(object(vec![("ok", boolean())]))
        .webhook(Webhook::new("application/json", "x-signature", |_| true))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(safe_method.is_err());

    let signature_redeclared = Endpoint::builder()
        .method("POST")
        .path("/hooks/x")
        .public()
        .headers(object(vec![("x-signature", string())]))
        .body(object(vec![]))
        .output(object(vec![("ok", boolean())]))
        .webhook(Webhook::new("application/json", "x-signature", |_| true))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(signature_redeclared.is_err());
}
