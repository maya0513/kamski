//! Input validation (all positions combined, spec B-10) and response
//! rendering under the declared output and headers (B-06/B-13..B-16).

use kamski_core::{ParamValue, Request, Response, parse_query};
use kamski_validation::{Issue, Map, PathSegment, Schema, Value, validate, validation_message};

use crate::body::{MediaType, parse_form, parse_multipart};
use crate::dispatch::{Call, HandlerOutcome};
use crate::output::{
    attach_declared, content_disposition, encode_sse, raw_media_type_allowed, render_csv,
};
use crate::types::{BodyKind, HandlerResult, Input, Output};
use crate::{Endpoint, Router};

impl Endpoint {
    pub(crate) fn validate_input(
        &self,
        req: &Request,
        params: Vec<(String, ParamValue)>,
        media: Option<&MediaType>,
        call: &Call<'_>,
    ) -> (Input, Vec<Issue>) {
        let mut issues = Vec::new();

        let params_value = match &self.params {
            Some(schema) => {
                let mut object = Map::new();
                for (name, value) in params {
                    let value = match value {
                        ParamValue::Single(segment) => Value::String(segment),
                        ParamValue::Rest(segments) => {
                            Value::Array(segments.into_iter().map(Value::String).collect())
                        }
                    };
                    object.insert(name, value);
                }
                validate_position(schema, Value::Object(object), "params", &mut issues)
            }
            None => Value::Null,
        };

        let query_value = match &self.query {
            Some(schema) => {
                let raw = parse_query(&req.query, schema);
                validate_position(schema, raw, "query", &mut issues)
            }
            None => Value::Null,
        };

        let body_value = match &self.body {
            Some(schema) => self.validate_body(req, schema, media, &mut issues),
            None => Value::Null,
        };

        let headers_value = match &self.headers {
            Some(schema) => {
                let raw = headers_object(req, schema);
                validate_position(schema, raw, "headers", &mut issues)
            }
            None => Value::Null,
        };

        (
            Input {
                params: params_value,
                query: query_value,
                body: body_value,
                headers: headers_value,
                client_ip: call.ctx.client_ip().map(str::to_string),
                request_id: call.request_id.clone(),
            },
            issues,
        )
    }

    fn validate_body(
        &self,
        req: &Request,
        schema: &Schema,
        media: Option<&MediaType>,
        issues: &mut Vec<Issue>,
    ) -> Value {
        match self.body_kind {
            BodyKind::Json => {
                if req.body.iter().all(|b| b.is_ascii_whitespace()) {
                    // An empty body is a validation failure against
                    // null, not invalid JSON (spec B-08).
                    validate_position(schema, Value::Null, "body", issues)
                } else {
                    match serde_json::from_slice::<Value>(&req.body) {
                        Ok(raw) => validate_position(schema, raw, "body", issues),
                        Err(_) => {
                            issues.push(body_issue("invalid_json"));
                            Value::Null
                        }
                    }
                }
            }
            BodyKind::Multipart => {
                let boundary = media.and_then(|m| m.param("boundary")).unwrap_or("");
                match parse_multipart(&req.body, boundary, schema) {
                    Some(raw) => validate_position(schema, raw, "body", issues),
                    None => {
                        issues.push(body_issue("invalid_form_data"));
                        Value::Null
                    }
                }
            }
            BodyKind::Form => match parse_form(&req.body, schema) {
                Some(raw) => validate_position(schema, raw, "body", issues),
                None => {
                    issues.push(body_issue("invalid_form_data"));
                    Value::Null
                }
            },
            BodyKind::Text => match std::str::from_utf8(&req.body) {
                Ok(text) => {
                    validate_position(schema, Value::String(text.to_string()), "body", issues)
                }
                Err(_) => {
                    issues.push(body_issue("not_a_string"));
                    Value::Null
                }
            },
        }
    }

    /// Render the handler result, reporting how it settled for the
    /// rate-limit and idempotency accounting (spec B-17/B-21).
    pub(crate) fn respond(
        &self,
        router: &Router,
        req: &Request,
        call: &Call<'_>,
        result: HandlerResult,
    ) -> (Response, HandlerOutcome) {
        let fail = |router: &Router| {
            router.report_error(
                req,
                call,
                "response_validation_failed",
                format!(
                    "handler for {} {} returned a response outside its declaration",
                    self.method_name, self.path
                ),
            );
            Response::error(500, "response_validation_failed")
        };
        match result {
            HandlerResult::Value(value) => {
                self.respond_value(router, req, call, Some(value), Vec::new(), Vec::new())
            }
            HandlerResult::WithResponse {
                value,
                headers,
                set_cookies,
            } => self.respond_value(router, req, call, value, headers, set_cookies),
            HandlerResult::Error {
                status,
                body,
                headers,
                set_cookies,
            } => {
                let Some(declared) = self.errors.iter().find(|e| e.status == status) else {
                    return (fail(router), HandlerOutcome::Failure);
                };
                let Ok(validated) = validate(&declared.schema, &body) else {
                    return (fail(router), HandlerOutcome::Failure);
                };
                let mut response = Response::json(status, &validated);
                match attach_declared(&mut response, &declared.headers, headers, set_cookies) {
                    Some(()) => (response, HandlerOutcome::DeclaredError),
                    None => (fail(router), HandlerOutcome::Failure),
                }
            }
            HandlerResult::Raw {
                content_type,
                body,
                headers,
                set_cookies,
            } => {
                let Output::Raw(declared) = &self.output else {
                    return (fail(router), HandlerOutcome::Failure);
                };
                if !raw_media_type_allowed(declared, &content_type) {
                    return (fail(router), HandlerOutcome::Failure);
                }
                let mut response = Response {
                    status: self.status,
                    headers: vec![("content-type".to_string(), content_type)],
                    body,
                };
                match attach_declared(&mut response, &self.response_headers, headers, set_cookies) {
                    Some(()) => (response, HandlerOutcome::Success),
                    None => (fail(router), HandlerOutcome::Failure),
                }
            }
            HandlerResult::Csv {
                rows,
                headers,
                set_cookies,
            } => {
                let Output::Csv(decl) = &self.output else {
                    return (fail(router), HandlerOutcome::Failure);
                };
                let Some(text) = render_csv(decl, &rows) else {
                    return (fail(router), HandlerOutcome::Failure);
                };
                let mut response = Response {
                    status: self.status,
                    headers: vec![
                        (
                            "content-type".to_string(),
                            "text/csv; charset=utf-8".to_string(),
                        ),
                        (
                            "content-disposition".to_string(),
                            content_disposition(&decl.filename),
                        ),
                    ],
                    body: text.into_bytes(),
                };
                match attach_declared(&mut response, &self.response_headers, headers, set_cookies) {
                    Some(()) => (response, HandlerOutcome::Success),
                    None => (fail(router), HandlerOutcome::Failure),
                }
            }
            HandlerResult::Sse {
                events,
                stream_error,
                headers,
                set_cookies,
            } => {
                let Output::Sse(decl) = &self.output else {
                    return (fail(router), HandlerOutcome::Failure);
                };
                let mut dropped: Vec<String> = Vec::new();
                let text = encode_sse(decl, &events, stream_error.as_ref(), &mut |reason| {
                    dropped.push(reason)
                });
                for reason in dropped {
                    router.report_error(req, call, "sse_event_dropped", reason);
                }
                let mut response = Response {
                    status: self.status,
                    headers: vec![
                        (
                            "content-type".to_string(),
                            "text/event-stream; charset=utf-8".to_string(),
                        ),
                        ("cache-control".to_string(), "no-cache".to_string()),
                    ],
                    body: text.into_bytes(),
                };
                match attach_declared(&mut response, &self.response_headers, headers, set_cookies) {
                    Some(()) => (response, HandlerOutcome::Success),
                    None => (fail(router), HandlerOutcome::Failure),
                }
            }
            HandlerResult::SocketAccept {
                headers,
                set_cookies,
            } => {
                if !matches!(self.output, Output::Socket(_)) {
                    return (fail(router), HandlerOutcome::Failure);
                }
                // The core judges the upgrade; the handshake accept
                // value and frame codec belong to the transport.
                let mut response = Response {
                    status: 101,
                    headers: vec![
                        ("upgrade".to_string(), "websocket".to_string()),
                        ("connection".to_string(), "Upgrade".to_string()),
                    ],
                    body: Vec::new(),
                };
                match attach_declared(&mut response, &self.response_headers, headers, set_cookies) {
                    Some(()) => (response, HandlerOutcome::Success),
                    None => (fail(router), HandlerOutcome::Failure),
                }
            }
        }
    }

    fn respond_value(
        &self,
        router: &Router,
        req: &Request,
        call: &Call<'_>,
        value: Option<Value>,
        headers: Vec<(String, String)>,
        set_cookies: Vec<String>,
    ) -> (Response, HandlerOutcome) {
        let fail = || {
            router.report_error(
                req,
                call,
                "response_validation_failed",
                format!(
                    "handler for {} {} returned a response outside its declaration",
                    self.method_name, self.path
                ),
            );
            Response::error(500, "response_validation_failed")
        };
        let mut response = match (&self.output, value) {
            (Output::Schema(schema), Some(value)) => match validate(schema, &value) {
                Ok(validated) => Response::json(self.status, &validated),
                Err(_) => return (fail(), HandlerOutcome::Failure),
            },
            (Output::NoContent, None) => Response::no_content(self.status),
            _ => return (fail(), HandlerOutcome::Failure),
        };
        match attach_declared(&mut response, &self.response_headers, headers, set_cookies) {
            Some(()) => (response, HandlerOutcome::Success),
            None => (fail(), HandlerOutcome::Failure),
        }
    }
}

fn validate_position(
    schema: &Schema,
    raw: Value,
    position: &str,
    issues: &mut Vec<Issue>,
) -> Value {
    match validate(schema, &raw) {
        Ok(validated) => validated,
        Err(position_issues) => {
            for mut issue in position_issues {
                issue.path.insert(0, PathSegment::Key(position.to_string()));
                issues.push(issue);
            }
            Value::Null
        }
    }
}

fn body_issue(code: &'static str) -> Issue {
    let mut params = Map::new();
    params.insert("field".to_string(), Value::String("body".to_string()));
    Issue {
        path: vec![PathSegment::Key("body".to_string())],
        code,
        message: validation_message(code, &params).unwrap_or_else(|| format!("body failed {code}")),
        params,
    }
}

fn headers_object(req: &Request, schema: &Schema) -> Value {
    let mut object = Map::new();
    if let Schema::Object(fields) = schema {
        for (name, _) in fields {
            if let Some(value) = req.header(&name.to_ascii_lowercase()) {
                object.insert(name.clone(), Value::String(value.to_string()));
            }
        }
    }
    Value::Object(object)
}
