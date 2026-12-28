//! Declaration introspection (B-53), store-scope transport refusal
//! (B-50), and the testing harness (B-45).

use std::sync::Arc;

use kamski_backend::{
    AuthInfo, BodyKind, Cors, Endpoint, EndpointIdempotency, HandlerResult, JobsHarness,
    OutputInfo, RateCounting, RateLimit, RateLimitKey, RateLimitKeyKind, ResponseHeader, Router,
    StoreScopeDeclaration, TestClient, TransportDeclaration,
};
use kamski_core::{Capability, Method, Prior, Request, Requirement, Response};
use kamski_stores::{MemoryIdempotencyStore, MemoryRateLimitStore, Scope};
use kamski_validation::{Value, boolean, number, object, optional, string};
use serde_json::json;

struct SessionCsrf;
impl Requirement for SessionCsrf {
    fn name(&self) -> &str {
        "session"
    }
    fn provides(&self) -> &[Capability] {
        const { &[Capability::new("session", 3), Capability::new("csrf", 3)] }
    }
    fn resolve(&self, _req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        Ok(json!({ "id": "s1", "data": { "userId": "u1" } }))
    }
}

fn orders_endpoint() -> Endpoint {
    Endpoint::builder()
        .method("POST")
        .path("/orders/[id]")
        .requires(vec![Box::new(SessionCsrf)])
        .requirement_headers(vec!["x-csrf-token"])
        .store_scopes(vec![StoreScopeDeclaration::requirement(
            "session",
            "session",
            Scope::Shared,
        )])
        .params(object(vec![("id", string())]))
        .query(object(vec![("dry", optional(boolean()))]))
        .headers(object(vec![("x-trace", optional(string()))]))
        .body(object(vec![("item", string()), ("count", number())]))
        .output(object(vec![("ok", boolean())]))
        .status(201)
        .error_with_headers(
            410,
            object(vec![("error", string())]),
            vec![ResponseHeader::required("retry-after", string())],
        )
        .response_header(ResponseHeader::new("x-order-id", string()))
        .rate_limit(
            RateLimit::new(5, 900, Arc::new(MemoryRateLimitStore::new()))
                .counting(RateCounting::Failures)
                .reset_on_success(true)
                .key(RateLimitKey::Session),
        )
        .idempotency(EndpointIdempotency::new(
            |_, _| Some("u1".to_string()),
            Arc::new(MemoryIdempotencyStore::new()),
        ))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .unwrap()
}

#[test]
fn declaration_introspection_reads_the_whole_declaration() {
    let endpoint = orders_endpoint();
    let declaration = endpoint.declaration();
    assert_eq!(declaration.method, Method::Post);
    assert_eq!(declaration.method_name, "POST");
    assert_eq!(declaration.path, "/orders/[id]");
    assert!(declaration.params.is_some());
    assert!(declaration.query.is_some());
    assert!(declaration.headers.is_some());
    let body = declaration.body.as_ref().unwrap();
    assert_eq!(body.kind, BodyKind::Json);
    assert!(body.schema.description().is_some());
    assert!(matches!(declaration.output, OutputInfo::Schema(_)));
    assert_eq!(declaration.status, 201);
    assert_eq!(declaration.errors.len(), 1);
    assert_eq!(declaration.errors[0].status, 410);
    assert_eq!(declaration.errors[0].headers[0].name, "retry-after");
    assert!(declaration.errors[0].headers[0].required);
    assert_eq!(declaration.response_headers[0].name, "x-order-id");
    assert!(declaration.auth.has_session());
    assert!(declaration.auth.has_csrf());
    let AuthInfo::Requires(requirements) = &declaration.auth else {
        panic!("requires");
    };
    assert_eq!(requirements[0].name, "session");
    assert_eq!(requirements[0].provides[0].name, "session");
    assert_eq!(requirements[0].provides[0].instance, 3);
    assert_eq!(declaration.requirement_headers, vec!["x-csrf-token"]);
    assert_eq!(declaration.store_scopes[0].scope, Scope::Shared);
    assert!(declaration.cors.is_none());
    assert!(declaration.webhook.is_none());
    let idempotency = declaration.idempotency.as_ref().unwrap();
    assert_eq!(idempotency.retain_pending_ms, 60_000);
    assert_eq!(idempotency.store_scope, Scope::Process);
    assert_eq!(declaration.rate_limits.len(), 1);
    let limit = &declaration.rate_limits[0];
    assert_eq!(limit.limit, 5);
    assert_eq!(limit.window_seconds, 900);
    assert_eq!(limit.counting, RateCounting::Failures);
    assert_eq!(limit.key, RateLimitKeyKind::Session);
    assert!(limit.reset_on_success);
    assert_eq!(limit.store_scope, Scope::Process);

    let mut router = Router::new();
    router.register(endpoint).unwrap();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/ping")
                .public()
                .cors(Cors::new(vec!["https://partner.example"]))
                .output_no_content()
                .build(|_, _| HandlerResult::no_content())
                .unwrap(),
        )
        .unwrap();
    assert_eq!(router.endpoint_count(), 2);
    let declarations = router.declarations();
    assert_eq!(declarations.len(), 2);
    let ping = declarations.iter().find(|d| d.path == "/ping").unwrap();
    assert!(matches!(ping.output, OutputInfo::NoContent));
    assert!(matches!(ping.auth, AuthInfo::Public));
    assert!(!ping.auth.has_session());
    assert!(ping.body.is_none());
    assert!(ping.rate_limits.is_empty());
    assert!(ping.idempotency.is_none());
    assert_eq!(
        ping.cors.as_ref().unwrap().origins,
        vec!["https://partner.example"]
    );
}

#[test]
fn session_capability_without_store_scope_is_a_declaration_error() {
    let error = Endpoint::builder()
        .method("GET")
        .path("/me")
        .requires(vec![Box::new(SessionCsrf)])
        .output(object(vec![("ok", boolean())]))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .err()
        .unwrap();
    assert!(error.0.contains("no store scope"), "{error}");
    assert!(
        error.0.contains("session_requirement_store_scope"),
        "{error}"
    );

    // An owner naming no requirement would be inert.
    let error = Endpoint::builder()
        .method("GET")
        .path("/me")
        .public()
        .store_scopes(vec![StoreScopeDeclaration::requirement(
            "session",
            "session",
            Scope::Shared,
        )])
        .output(object(vec![("ok", boolean())]))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .err()
        .unwrap();
    assert!(error.0.contains("neither"), "{error}");
}

fn session_endpoint(scope: Scope) -> Endpoint {
    Endpoint::builder()
        .method("GET")
        .path("/me")
        .requires(vec![Box::new(SessionCsrf)])
        .store_scopes(vec![StoreScopeDeclaration::requirement(
            "session", "session", scope,
        )])
        .output(object(vec![("ok", boolean())]))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .unwrap()
}

#[test]
fn multi_process_refuses_process_scope_session_store() {
    // Declared transport first, then registration.
    let mut router = Router::new();
    router
        .declare_transport(TransportDeclaration::multi_process())
        .unwrap();
    let error = router
        .register(session_endpoint(Scope::Process))
        .err()
        .unwrap();
    assert!(error.0.contains("\"session\" store"), "{error}");
    assert!(error.0.contains("multi-process"), "{error}");
    router.register(session_endpoint(Scope::Shared)).unwrap();

    // Registered first, then the transport declaration.
    let mut router = Router::new();
    router.register(session_endpoint(Scope::Process)).unwrap();
    let error = router
        .declare_transport(TransportDeclaration::multi_process())
        .err()
        .unwrap();
    assert!(error.0.contains("process scope"), "{error}");
    // The failed declaration does not stick.
    assert!(router.transport_declaration().is_none());
    router
        .declare_transport(TransportDeclaration::single_process())
        .unwrap();
}

#[test]
fn test_client_cookie_jar_and_client_ip() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/api/login")
                .public()
                .body(object(vec![("email", string())]))
                .output(object(vec![("ok", boolean())]))
                .build(|_, _| {
                    HandlerResult::with_cookies(
                        json!({ "ok": true }),
                        vec![
                            "kamski_session=abc; Path=/; HttpOnly".to_string(),
                            "scoped=1; Path=/api".to_string(),
                        ],
                    )
                })
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/api/me")
                .public()
                .headers(object(vec![("cookie", optional(string()))]))
                .query(object(vec![("page", optional(string()))]))
                .output(object(vec![("cookie", string()), ("page", string())]))
                .build(|input, _| {
                    HandlerResult::value(json!({
                        "cookie": input.headers["cookie"].as_str().unwrap_or(""),
                        "page": input.query["page"].as_str().unwrap_or(""),
                    }))
                })
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/api/logout")
                .public()
                .output(object(vec![("ok", boolean())]))
                .build(|_, _| {
                    HandlerResult::with_cookies(
                        json!({ "ok": true }),
                        vec!["kamski_session=; Path=/; Max-Age=0".to_string()],
                    )
                })
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/api/limited")
                .public()
                .output(object(vec![("ok", boolean())]))
                .rate_limit(
                    RateLimit::new(1, 900, Arc::new(MemoryRateLimitStore::new()))
                        .key(RateLimitKey::Ip)
                        .on_missing_ip(kamski_backend::OnMissingIp::Reject),
                )
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();

    let mut client = TestClient::new(router);
    // No client IP: the ip limit rejecting unknown IPs refuses.
    assert_eq!(client.post_json("/api/limited", json!({})).status(), 429);
    client.set_client_ip("203.0.113.7").unwrap();
    assert_eq!(client.post_json("/api/limited", json!({})).status(), 200);
    assert_eq!(client.post_json("/api/limited", json!({})).status(), 429);
    client.set_client_ip("203.0.113.8").unwrap();
    assert_eq!(client.post_json("/api/limited", json!({})).status(), 200);

    let response = client.post_json("/api/login", json!({ "email": "maya@example.com" }));
    assert_eq!(response.status(), 200);
    assert_eq!(client.cookie("kamski_session"), Some("abc"));
    let me = client.get("/api/me?page=2");
    assert_eq!(me.status(), 200);
    let cookie = me.json()["cookie"].as_str().unwrap().to_string();
    assert!(cookie.contains("kamski_session=abc"), "{cookie}");
    assert!(cookie.contains("scoped=1"), "{cookie}");
    assert_eq!(me.json()["page"], "2");

    client.post_json("/api/logout", json!({}));
    assert_eq!(client.cookie("kamski_session"), None);
    let me = client.get("/api/me");
    let cookie = me.json()["cookie"].as_str().unwrap().to_string();
    assert!(!cookie.contains("kamski_session"), "{cookie}");
}

#[test]
fn jobs_harness_fires_through_the_production_path() {
    use kamski_backend::{Delivery, JobDecl, Jobs, Overlap, Schedule};
    use kamski_validation::null;
    use std::sync::Mutex;

    let runs = Arc::new(Mutex::new(Vec::new()));
    let runs_in = runs.clone();
    let jobs = Jobs::declare(
        vec![JobDecl::new("digest", null(), move |_, context| {
            runs_in
                .lock()
                .unwrap()
                .push(context.schedule_id.clone().unwrap_or_default());
            Ok(())
        })],
        vec![
            Schedule::new("digest", "0 * * * *", Value::Null)
                .id("hourly")
                .time_zone("UTC")
                .overlap(Overlap::Skip),
            Schedule::new("digest", "30 * * * *", Value::Null)
                .id("direct")
                .time_zone("UTC")
                .delivery(Delivery::Direct),
        ],
    )
    .unwrap();
    let mut harness = JobsHarness::new(jobs).unwrap();
    let hour = 3600;
    assert!(matches!(
        harness.fire_schedule("hourly", hour).unwrap(),
        kamski_backend::FireResult::Enqueued { .. }
    ));
    assert!(matches!(
        harness.fire_schedule("hourly", hour).unwrap(),
        kamski_backend::FireResult::Duplicate { .. }
    ));
    assert!(matches!(
        harness.fire_schedule("hourly", hour + 3600).unwrap(),
        kamski_backend::FireResult::SkippedOverlap
    ));
    harness.drain();
    assert_eq!(runs.lock().unwrap().len(), 1);

    let fired = harness.fire_cron("30 * * * *", 1800).unwrap();
    assert_eq!(fired.len(), 1);
    assert_eq!(fired[0].0, "direct");
    assert!(matches!(fired[0].1, kamski_backend::FireResult::Ran));
    assert!(harness.fire_cron("15 * * * *", 900).is_err());

    harness.advance_ms(60_000);
    assert_eq!(harness.now_ms(), 60_000);
    assert_eq!(harness.pending_count(), 0);
    assert!(harness.dead_letters().is_empty());
}
