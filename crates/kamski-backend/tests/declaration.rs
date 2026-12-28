use kamski_backend::{Endpoint, HandlerResult, Router};
use kamski_core::{DeclarationError, Method, Request, Response};
use kamski_validation::{Value, boolean, literal, object, string};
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
fn declaration_errors_name_the_problem() {
    let no_auth = Endpoint::builder()
        .method("GET")
        .path("/x")
        .output(object(vec![]))
        .build(|_, _| HandlerResult::value(json!({})));
    assert!(matches!(no_auth, Err(DeclarationError(_))));

    let empty_requires = Endpoint::builder()
        .method("GET")
        .path("/x")
        .requires(vec![])
        .output(object(vec![]))
        .build(|_, _| HandlerResult::value(json!({})));
    assert!(empty_requires.is_err());

    let missing_params = Endpoint::builder()
        .method("GET")
        .path("/users/[id]")
        .public()
        .output(object(vec![]))
        .build(|_, _| HandlerResult::value(json!({})));
    let Err(error) = missing_params else {
        panic!("missing params declaration must fail");
    };
    assert!(error.to_string().contains("id"), "{error}");

    let rest_as_string = Endpoint::builder()
        .method("GET")
        .path("/files/[...path]")
        .public()
        .params(object(vec![("path", string())]))
        .output(object(vec![]))
        .build(|_, _| HandlerResult::value(json!({})));
    let Err(error) = rest_as_string else {
        panic!("rest declared as string must fail");
    };
    assert!(
        error.to_string().contains("array of segment strings"),
        "{error}"
    );

    let bad_method = Endpoint::builder()
        .method("FETCH")
        .path("/x")
        .public()
        .output(object(vec![]))
        .build(|_, _| HandlerResult::value(json!({})));
    assert!(bad_method.is_err());

    let head_with_body = Endpoint::builder()
        .method("HEAD")
        .path("/x")
        .public()
        .output(object(vec![]))
        .build(|_, _| HandlerResult::value(json!({})));
    assert!(head_with_body.is_err());

    let status_205 = Endpoint::builder()
        .method("GET")
        .path("/x")
        .public()
        .status(205)
        .output(object(vec![]))
        .build(|_, _| HandlerResult::value(json!({})));
    assert!(status_205.is_err());
}

#[test]
fn duplicate_registration_is_an_error() {
    let mut router = Router::new();
    let make = || {
        Endpoint::builder()
            .method("GET")
            .path("/x")
            .public()
            .output(object(vec![]))
            .build(|_, _| HandlerResult::value(json!({})))
            .unwrap()
    };
    router.register(make()).unwrap();
    assert!(router.register(make()).is_err());
}

#[test]
fn declared_errors_are_validated_and_undeclared_ones_are_500() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/things")
                .public()
                .output(object(vec![("ok", boolean())]))
                .error(409, object(vec![("error", literal(json!("slot_taken")))]))
                .build(|_, _| {
                    HandlerResult::error(409, json!({ "error": "slot_taken", "extra": 1 }))
                })
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/other")
                .public()
                .output(object(vec![("ok", boolean())]))
                .build(|_, _| HandlerResult::error(418, json!({ "error": "teapot" })))
                .unwrap(),
        )
        .unwrap();

    let response = router.dispatch(&request(Method::Post, "/things"));
    assert_eq!(response.status, 409);
    assert_eq!(body_json(&response), json!({ "error": "slot_taken" }));

    let response = router.dispatch(&request(Method::Post, "/other"));
    assert_eq!(response.status, 500);
    assert_eq!(
        body_json(&response),
        json!({ "error": "response_validation_failed" })
    );
}

#[test]
fn no_content_and_head_answer_without_a_body() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("DELETE")
                .path("/things")
                .public()
                .output_no_content()
                .build(|_, _| HandlerResult::no_content())
                .unwrap(),
        )
        .unwrap();
    router
        .register(
            Endpoint::builder()
                .method("HEAD")
                .path("/things")
                .public()
                .output_no_content()
                .build(|_, _| HandlerResult::no_content())
                .unwrap(),
        )
        .unwrap();

    let response = router.dispatch(&request(Method::Delete, "/things"));
    assert_eq!(response.status, 204);
    assert!(response.body.is_empty());
    let response = router.dispatch(&request(Method::Head, "/things"));
    assert_eq!(response.status, 200);
    assert!(response.body.is_empty());
}
