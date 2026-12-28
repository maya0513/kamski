//! Shared declaration helpers for the runtime tests. Each test
//! binary uses a subset, hence the dead-code allowance.

#![allow(dead_code)]

use kamski_backend::{Endpoint, HandlerResult};
use kamski_core::{Method, Request, Response, Schema};
use kamski_frontend::{Html, Page};
use serde_json::json;

pub fn request(method: Method, path: &str) -> Request {
    Request::new(method, path, "", vec![], vec![])
}

pub fn request_with(method: Method, path: &str, headers: Vec<(&str, &str)>) -> Request {
    Request::new(
        method,
        path,
        "",
        headers
            .into_iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect(),
        vec![],
    )
}

pub fn body(response: &Response) -> String {
    String::from_utf8(response.body.clone()).unwrap()
}

pub fn ok_endpoint(method: &str, path: &str) -> Endpoint {
    Endpoint::builder()
        .method(method)
        .path(path)
        .public()
        .output(Schema::Object(vec![("ok".to_string(), Schema::Boolean)]))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .unwrap()
}

pub fn param_endpoint(method: &str, path: &str, param: &str) -> Endpoint {
    Endpoint::builder()
        .method(method)
        .path(path)
        .public()
        .params(Schema::Object(vec![(
            param.to_string(),
            Schema::String {
                min_length: None,
                max_length: None,
                pattern: None,
            },
        )]))
        .output(Schema::Object(vec![("ok".to_string(), Schema::Boolean)]))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })))
        .unwrap()
}

pub fn text_page(path: &str, text: &'static str) -> Page {
    Page::builder(path)
        .render(move |_| Ok(Html::text(text)))
        .build()
        .unwrap()
}
