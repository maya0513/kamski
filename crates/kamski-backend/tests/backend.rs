use kamski_backend::{Endpoint, HandlerResult, Router};
use kamski_core::{Method, Prior, Request, Requirement, Response};
use kamski_validation::{
    Value, array, boolean, coerce_number, literal, number, object, string, union,
};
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

fn json_body(req: &mut Request, body: &str) {
    req.headers
        .push(("content-type".into(), "application/json".into()));
    req.body = body.as_bytes().to_vec();
}

fn body_json(response: &Response) -> Value {
    serde_json::from_slice(&response.body).unwrap()
}

struct Deny;

impl Requirement for Deny {
    fn name(&self) -> &str {
        "deny"
    }
    fn resolve(&self, _req: &Request, _prior: &Prior<'_>) -> Result<Value, Response> {
        Err(Response::error(401, "unauthorized"))
    }
}

#[test]
fn unknown_path_and_wrong_method_are_both_json_404() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/api/halls")
                .public()
                .output(object(vec![("ok", boolean())]))
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();
    for req in [
        request(Method::Get, "/nope"),
        request(Method::Delete, "/api/halls"),
    ] {
        let response = router.dispatch(&req);
        assert_eq!(response.status, 404);
        assert_eq!(body_json(&response), json!({ "error": "not_found" }));
    }
}

#[test]
fn params_are_decoded_then_validated() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/users/[id]")
                .public()
                .params(object(vec![("id", string().min_length(2).unwrap())]))
                .output(object(vec![("id", string())]))
                .build(|input, _| HandlerResult::value(json!({ "id": input.params["id"] })))
                .unwrap(),
        )
        .unwrap();

    let response = router.dispatch(&request(Method::Get, "/users/a%20b"));
    assert_eq!(response.status, 200);
    assert_eq!(body_json(&response), json!({ "id": "a b" }));

    let response = router.dispatch(&request(Method::Get, "/users/a"));
    assert_eq!(response.status, 400);
    let body = body_json(&response);
    assert_eq!(body["error"], json!("validation_failed"));
    assert_eq!(body["issues"][0]["path"], json!(["params", "id"]));
    assert_eq!(body["issues"][0]["code"], json!("string_too_short"));
    assert_eq!(
        body["issues"][0]["message"],
        json!("id must be at least 2 characters long")
    );
    assert_eq!(body["issues"][0]["params"]["field"], json!("id"));
    assert_eq!(body["issues"][0]["params"]["minLength"], json!(2));
}

#[test]
fn query_scalars_take_the_first_value_and_coerce() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/list")
                .public()
                .query(object(vec![(
                    "page",
                    coerce_number().int().unwrap().min(1.0).unwrap(),
                )]))
                .output(object(vec![("page", number().int().unwrap())]))
                .build(|input, _| HandlerResult::value(json!({ "page": input.query["page"] })))
                .unwrap(),
        )
        .unwrap();

    let mut req = request(Method::Get, "/list");
    req.query = "page=2&page=abc".into();
    let response = router.dispatch(&req);
    assert_eq!(response.status, 200);
    assert_eq!(body_json(&response)["page"].as_f64(), Some(2.0));

    for query in ["page=abc", ""] {
        let mut req = request(Method::Get, "/list");
        req.query = query.into();
        let response = router.dispatch(&req);
        assert_eq!(response.status, 400, "query {query:?}");
        assert_eq!(
            body_json(&response)["issues"][0]["path"],
            json!(["query", "page"])
        );
    }
    let mut req = request(Method::Get, "/list");
    req.query = "page=abc".into();
    assert_eq!(
        body_json(&router.dispatch(&req))["issues"][0]["code"],
        json!("not_a_number")
    );
}

#[test]
fn rest_params_bind_decoded_segments() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/files/[...path]")
                .public()
                .params(object(vec![("path", array(string()))]))
                .output(object(vec![("path", array(string()))]))
                .build(|input, _| HandlerResult::value(json!({ "path": input.params["path"] })))
                .unwrap(),
        )
        .unwrap();

    let response = router.dispatch(&request(Method::Get, "/files"));
    assert_eq!(body_json(&response), json!({ "path": [] }));
    let response = router.dispatch(&request(Method::Get, "/files/a%2Fb/c"));
    assert_eq!(body_json(&response), json!({ "path": ["a/b", "c"] }));
}

#[test]
fn specificity_decides_route_conflicts_not_registration_order() {
    let build = |static_first: bool| {
        let mut router = Router::new();
        let static_endpoint = Endpoint::builder()
            .method("GET")
            .path("/users/new")
            .public()
            .output(object(vec![("who", string())]))
            .build(|_, _| HandlerResult::value(json!({ "who": "static" })))
            .unwrap();
        let param_endpoint = Endpoint::builder()
            .method("GET")
            .path("/users/[id]")
            .public()
            .params(object(vec![("id", string())]))
            .output(object(vec![("who", string())]))
            .build(|input, _| HandlerResult::value(json!({ "who": input.params["id"] })))
            .unwrap();
        if static_first {
            router.register(static_endpoint).unwrap();
            router.register(param_endpoint).unwrap();
        } else {
            router.register(param_endpoint).unwrap();
            router.register(static_endpoint).unwrap();
        }
        router
    };
    // Static beats parameter whichever was registered first (B-02).
    for static_first in [true, false] {
        let response = build(static_first).dispatch(&request(Method::Get, "/users/new"));
        assert_eq!(body_json(&response), json!({ "who": "static" }));
        let response = build(static_first).dispatch(&request(Method::Get, "/users/42"));
        assert_eq!(body_json(&response), json!({ "who": "42" }));
    }
}

#[test]
fn handler_panic_and_bad_output_are_500_without_details() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/boom")
                .public()
                .output(object(vec![("ok", boolean())]))
                .build(|_, _| panic!("secret internal detail"))
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/bad-output")
                .public()
                .output(object(vec![("ok", boolean())]))
                .build(|_, _| HandlerResult::value(json!({ "ok": "yes", "extra": 1 })))
                .unwrap(),
        )
        .unwrap();

    let response = router.dispatch(&request(Method::Get, "/boom"));
    assert_eq!(response.status, 500);
    assert_eq!(body_json(&response), json!({ "error": "internal_error" }));
    assert!(!String::from_utf8_lossy(&response.body).contains("secret"));

    let response = router.dispatch(&request(Method::Get, "/bad-output"));
    assert_eq!(response.status, 500);
    assert_eq!(
        body_json(&response),
        json!({ "error": "response_validation_failed" })
    );
}

#[test]
fn requirements_resolve_before_input_validation() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/things")
                .requires(vec![Box::new(Deny)])
                .body(object(vec![("name", string())]))
                .output(object(vec![("ok", boolean())]))
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();
    let mut req = request(Method::Post, "/things");
    json_body(&mut req, "{broken");
    let response = router.dispatch(&req);
    assert_eq!(response.status, 401);
}

#[test]
fn body_rules_413_415_invalid_json_and_empty_body() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/things")
                .public()
                .body(object(vec![(
                    "slot",
                    union(vec![literal(json!("morning")), literal(json!("evening"))]),
                )]))
                .output(object(vec![("ok", boolean())]))
                .max_body_bytes(32)
                .build(|_, _| HandlerResult::value(json!({ "ok": true })))
                .unwrap(),
        )
        .unwrap();

    let mut req = request(Method::Post, "/things");
    json_body(&mut req, "{\"slot\":\"morning\",\"pad\":\"0123456789\"}");
    assert_eq!(router.dispatch(&req).status, 413);

    let mut req = request(Method::Post, "/things");
    req.body = b"{\"slot\":\"morning\"}".to_vec();
    let response = router.dispatch(&req);
    assert_eq!(response.status, 415);
    assert_eq!(
        body_json(&response),
        json!({ "error": "unsupported_media_type" })
    );

    let mut req = request(Method::Post, "/things");
    req.headers.push((
        "content-type".into(),
        "application/vnd.x+json; charset=utf-8".into(),
    ));
    req.body = b"{broken".to_vec();
    let response = router.dispatch(&req);
    assert_eq!(response.status, 400);
    let body = body_json(&response);
    assert_eq!(body["issues"][0]["path"], json!(["body"]));
    assert_eq!(body["issues"][0]["code"], json!("invalid_json"));

    let mut req = request(Method::Post, "/things");
    json_body(&mut req, "");
    let response = router.dispatch(&req);
    assert_eq!(response.status, 400);
    assert_eq!(
        body_json(&response)["issues"][0]["code"],
        json!("not_an_object")
    );
}
