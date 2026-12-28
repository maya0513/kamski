use kamski_backend::{Endpoint, HandlerResult, ResponseHeader, Router};
use kamski_core::{Method, Request, Response};
use kamski_validation::{
    FileOptions, Value, array, boolean, coerce_boolean, coerce_number, file, literal, number,
    object, optional, string, undescribed,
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

fn body_json(response: &Response) -> Value {
    serde_json::from_slice(&response.body).unwrap()
}

fn ok_output() -> kamski_validation::Schema {
    object(vec![("ok", boolean())])
}

#[test]
fn placement_rules_are_declaration_errors() {
    let json_coerce = Endpoint::builder()
        .method("POST")
        .path("/x")
        .public()
        .body(object(vec![("n", coerce_number())]))
        .output(ok_output())
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(json_coerce.is_err());

    let output_coerce = Endpoint::builder()
        .method("GET")
        .path("/x")
        .public()
        .output(object(vec![("n", coerce_number())]))
        .build(|_, _| HandlerResult::value(json!({ "n": 1 })));
    assert!(output_coerce.is_err());

    let query_file = Endpoint::builder()
        .method("GET")
        .path("/x")
        .public()
        .query(object(vec![("f", file(FileOptions::default()).unwrap())]))
        .output(ok_output())
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(query_file.is_err());

    let json_undescribed = Endpoint::builder()
        .method("POST")
        .path("/x")
        .public()
        .body(object(vec![("n", undescribed(number()))]))
        .output(ok_output())
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(json_undescribed.is_err());

    // Multipart is the one place coerce, file, and undescribed meet.
    let multipart = Endpoint::builder()
        .method("POST")
        .path("/x")
        .public()
        .body_multipart(object(vec![
            ("n", coerce_number()),
            ("f", file(FileOptions::default()).unwrap()),
            ("u", undescribed(string())),
        ]))
        .output(ok_output())
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(multipart.is_ok());

    let headers_file = Endpoint::builder()
        .method("GET")
        .path("/x")
        .public()
        .headers(object(vec![(
            "x-file",
            file(FileOptions::default()).unwrap(),
        )]))
        .output(ok_output())
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(headers_file.is_err());
}

#[test]
fn headers_schema_validates_and_coerces() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("GET")
                .path("/x")
                .public()
                .headers(object(vec![
                    ("x-count", coerce_number().int().unwrap()),
                    ("x-note", optional(string())),
                ]))
                .output(object(vec![("count", number().int().unwrap())]))
                .build(|input, _| {
                    HandlerResult::value(json!({ "count": input.headers["x-count"] }))
                })
                .unwrap(),
        )
        .unwrap();
    let mut req = request(Method::Get, "/x");
    req.headers.push(("X-Count".into(), "42".into()));
    let response = router.dispatch(&req);
    assert_eq!(body_json(&response), json!({ "count": 42 }));

    let response = router.dispatch(&request(Method::Get, "/x"));
    assert_eq!(response.status, 400);
    assert_eq!(
        body_json(&response)["issues"][0]["path"][0],
        json!("headers")
    );

    let duplicate = Endpoint::builder()
        .method("GET")
        .path("/y")
        .public()
        .headers(object(vec![("x-a", string()), ("X-A", string())]))
        .output(ok_output())
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    assert!(duplicate.is_err());
}

#[test]
fn declared_response_and_error_headers_are_enforced() {
    let make = |headers: Vec<(String, String)>| {
        let mut router = Router::new();
        router
            .register(
                Endpoint::builder()
                    .method("GET")
                    .path("/x")
                    .public()
                    .output(ok_output())
                    .response_header(ResponseHeader::required("etag", string()))
                    .error_with_headers(
                        412,
                        object(vec![("error", literal(json!("stale")))]),
                        vec![ResponseHeader::required("etag", string())],
                    )
                    .build(move |_, _| {
                        HandlerResult::with_headers(json!({ "ok": true }), headers.clone())
                    })
                    .unwrap(),
            )
            .unwrap();
        router
    };
    let response =
        make(vec![("ETag".into(), "\"v1\"".into())]).dispatch(&request(Method::Get, "/x"));
    assert_eq!(response.status, 200);
    assert_eq!(response.header("etag"), Some("\"v1\""));

    // Missing required and undeclared headers are both 500.
    assert_eq!(
        make(vec![]).dispatch(&request(Method::Get, "/x")).status,
        500
    );
    assert_eq!(
        make(vec![
            ("etag".into(), "\"v1\"".into()),
            ("x-surprise".into(), "1".into()),
        ])
        .dispatch(&request(Method::Get, "/x"))
        .status,
        500
    );

    // Declared error headers ride the error response.
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("PUT")
                .path("/x")
                .public()
                .output(ok_output())
                .error_with_headers(
                    412,
                    object(vec![("error", literal(json!("stale")))]),
                    vec![ResponseHeader::required("etag", string())],
                )
                .build(|_, _| {
                    HandlerResult::error_with_headers(
                        412,
                        json!({ "error": "stale" }),
                        vec![("etag".into(), "\"v2\"".into())],
                    )
                })
                .unwrap(),
        )
        .unwrap();
    let response = router.dispatch(&request(Method::Put, "/x"));
    assert_eq!(response.status, 412);
    assert_eq!(response.header("etag"), Some("\"v2\""));
}

type Part<'a> = (&'a str, Option<&'a str>, Option<&'a str>, &'a [u8]);

fn multipart_body(boundary: &str, parts: &[Part<'_>]) -> Vec<u8> {
    let mut body = Vec::new();
    for (name, filename, content_type, content) in parts {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        let mut disposition = format!("Content-Disposition: form-data; name=\"{name}\"");
        if let Some(filename) = filename {
            disposition.push_str(&format!("; filename=\"{filename}\""));
        }
        body.extend_from_slice(disposition.as_bytes());
        body.extend_from_slice(b"\r\n");
        if let Some(content_type) = content_type {
            body.extend_from_slice(format!("Content-Type: {content_type}\r\n").as_bytes());
        }
        body.extend_from_slice(b"\r\n");
        body.extend_from_slice(content);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    body
}

#[test]
fn multipart_collects_arrays_files_and_coerces() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/upload")
                .public()
                .body_multipart(object(vec![
                    ("title", string()),
                    ("count", coerce_number().int().unwrap()),
                    ("tag", array(string())),
                    (
                        "photo",
                        file(FileOptions {
                            max_size: Some(10),
                            types: Some(vec!["image/png".to_string()]),
                        })
                        .unwrap(),
                    ),
                ]))
                .output(object(vec![(
                    "body",
                    object(vec![
                        ("title", string()),
                        ("count", number().int().unwrap()),
                        ("tag", array(string())),
                    ]),
                )]))
                .build(|input, _| {
                    assert_eq!(input.body["photo"]["name"], json!("a.png"));
                    assert_eq!(input.body["photo"]["type"], json!("image/png"));
                    assert_eq!(input.body["photo"]["size"], json!(3));
                    assert_eq!(input.body["photo"]["bytes"], json!([1, 2, 3]));
                    HandlerResult::value(json!({
                        "body": {
                            "title": input.body["title"],
                            "count": input.body["count"],
                            "tag": input.body["tag"],
                        }
                    }))
                })
                .unwrap(),
        )
        .unwrap();
    let mut req = request(Method::Post, "/upload");
    req.headers.push((
        "content-type".into(),
        "multipart/form-data; boundary=abc".into(),
    ));
    req.body = multipart_body(
        "abc",
        &[
            ("title", None, None, b"first"),
            ("title", None, None, b"second"),
            ("count", None, None, b"7"),
            ("tag", None, None, b"x"),
            ("tag", None, None, b"y"),
            ("photo", Some("a.png"), Some("image/png"), &[1, 2, 3]),
        ],
    );
    let response = router.dispatch(&req);
    assert_eq!(
        response.status,
        200,
        "{}",
        String::from_utf8_lossy(&response.body)
    );
    assert_eq!(
        body_json(&response),
        json!({ "body": { "title": "first", "count": 7, "tag": ["x", "y"] } })
    );

    // JSON to a multipart endpoint is 415; garbage is invalid_form_data.
    let mut req = request(Method::Post, "/upload");
    req.headers
        .push(("content-type".into(), "application/json".into()));
    req.body = b"{}".to_vec();
    assert_eq!(router.dispatch(&req).status, 415);

    let mut req = request(Method::Post, "/upload");
    req.headers.push((
        "content-type".into(),
        "multipart/form-data; boundary=abc".into(),
    ));
    req.body = b"not form data".to_vec();
    let response = router.dispatch(&req);
    assert_eq!(response.status, 400);
    assert_eq!(
        body_json(&response)["issues"][0]["code"],
        json!("invalid_form_data")
    );
}

#[test]
fn form_body_coerces_and_collects() {
    let mut router = Router::new();
    router
        .register(
            Endpoint::builder()
                .method("POST")
                .path("/form")
                .public()
                .body_form(object(vec![
                    ("agree", coerce_boolean()),
                    ("tag", array(string())),
                ]))
                .output(object(vec![("agree", boolean()), ("tag", array(string()))]))
                .build(|input, _| HandlerResult::value(input.body.clone()))
                .unwrap(),
        )
        .unwrap();
    let mut req = request(Method::Post, "/form");
    req.headers.push((
        "content-type".into(),
        "application/x-www-form-urlencoded".into(),
    ));
    req.body = b"agree=on&tag=a+b&tag=c".to_vec();
    let response = router.dispatch(&req);
    assert_eq!(
        body_json(&response),
        json!({ "agree": true, "tag": ["a b", "c"] })
    );
}
