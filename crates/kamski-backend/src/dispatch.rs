use std::panic::{AssertUnwindSafe, catch_unwind};

use kamski_core::{ParamValue, Prior, Request, Resolved, ResolvedValue, Response, parse_query};
use kamski_validation::{Issue, PathSegment, Schema, Value, validate};
use serde_json::{Map, json};

use crate::{Auth, Endpoint, HandlerResult, Input, Output, Router};

const MAX_ISSUES: usize = 100;

impl Router {
    pub fn dispatch(&self, req: &Request) -> Response {
        let mut matched = None;
        for endpoint in &self.endpoints {
            if endpoint.method != req.method {
                continue;
            }
            if let Some(params) = endpoint.pattern.match_path(&req.path) {
                matched = Some((endpoint, params));
                break;
            }
        }
        let Some((endpoint, params)) = matched else {
            return Response::error(404, "not_found");
        };
        endpoint.dispatch(req, params)
    }
}

impl Endpoint {
    fn dispatch(&self, req: &Request, params: Vec<(String, ParamValue)>) -> Response {
        if self.body.is_some() && req.body.len() > self.max_body_bytes {
            return Response::error(413, "payload_too_large");
        }

        let mut resolved: Vec<ResolvedValue> = Vec::new();
        if let Auth::Requires(requirements) = &self.auth {
            for requirement in requirements {
                let prior = Prior::new(&resolved);
                let outcome = catch_unwind(AssertUnwindSafe(|| requirement.resolve(req, &prior)));
                match outcome {
                    Ok(Ok(value)) => resolved.push(ResolvedValue::new(
                        requirement.name(),
                        requirement.provides().to_vec(),
                        value,
                    )),
                    Ok(Err(response)) => return response,
                    Err(_) => return Response::error(500, "internal_error"),
                }
            }
        }
        let resolved = Resolved::new(resolved);

        if self.body.is_some() && !is_json_content_type(req.header("content-type")) {
            return Response::error(415, "unsupported_media_type");
        }

        let (input, issues) = self.validate_input(req, params);
        if !issues.is_empty() {
            let issues: Vec<Value> = issues
                .into_iter()
                .take(MAX_ISSUES)
                .map(|issue| serde_json::to_value(issue).unwrap_or(Value::Null))
                .collect();
            return Response::json(
                400,
                &json!({ "error": "validation_failed", "issues": issues }),
            );
        }

        let outcome = catch_unwind(AssertUnwindSafe(|| (self.handler)(&input, &resolved)));
        let Ok(result) = outcome else {
            return Response::error(500, "internal_error");
        };
        self.respond(result)
    }

    fn validate_input(
        &self,
        req: &Request,
        params: Vec<(String, ParamValue)>,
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
            Some(schema) => {
                if req.body.iter().all(|b| b.is_ascii_whitespace()) {
                    validate_position(schema, Value::Null, "body", &mut issues)
                } else {
                    match serde_json::from_slice::<Value>(&req.body) {
                        Ok(raw) => validate_position(schema, raw, "body", &mut issues),
                        Err(_) => {
                            issues.push(invalid_json_issue());
                            Value::Null
                        }
                    }
                }
            }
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
            },
            issues,
        )
    }

    fn respond(&self, result: HandlerResult) -> Response {
        match result {
            HandlerResult::Value(value) => self.respond_value(Some(value), Vec::new(), Vec::new()),
            HandlerResult::WithResponse {
                value,
                headers,
                set_cookies,
            } => self.respond_value(value, headers, set_cookies),
            HandlerResult::Error {
                status,
                body,
                headers,
                set_cookies,
            } => {
                let Some((_, schema)) = self.errors.iter().find(|(s, _)| *s == status) else {
                    return Response::error(500, "response_validation_failed");
                };
                match validate(schema, &body) {
                    Ok(validated) => {
                        let mut response = Response::json(status, &validated);
                        attach(&mut response, headers, set_cookies);
                        response
                    }
                    Err(_) => Response::error(500, "response_validation_failed"),
                }
            }
        }
    }

    fn respond_value(
        &self,
        value: Option<Value>,
        headers: Vec<(String, String)>,
        set_cookies: Vec<String>,
    ) -> Response {
        match (&self.output, value) {
            (Output::Schema(schema), Some(value)) => match validate(schema, &value) {
                Ok(validated) => {
                    let mut response = Response::json(self.status, &validated);
                    attach(&mut response, headers, set_cookies);
                    response
                }
                Err(_) => Response::error(500, "response_validation_failed"),
            },
            (Output::NoContent, None) => {
                let mut response = Response::no_content(self.status);
                attach(&mut response, headers, set_cookies);
                response
            }
            _ => Response::error(500, "response_validation_failed"),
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

fn invalid_json_issue() -> Issue {
    let mut params = Map::new();
    params.insert("field".to_string(), Value::String("body".to_string()));
    Issue {
        path: vec![PathSegment::Key("body".to_string())],
        code: "invalid_json",
        message: "body must be valid JSON".to_string(),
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
    } else {
        for (name, value) in &req.headers {
            object
                .entry(name.clone())
                .or_insert_with(|| Value::String(value.clone()));
        }
    }
    Value::Object(object)
}

fn is_json_content_type(content_type: Option<&str>) -> bool {
    let Some(content_type) = content_type else {
        return false;
    };
    let media_type = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    media_type == "application/json" || media_type.ends_with("+json")
}

fn attach(response: &mut Response, headers: Vec<(String, String)>, set_cookies: Vec<String>) {
    response.headers.extend(headers);
    for cookie in set_cookies {
        response.headers.push(("set-cookie".to_string(), cookie));
    }
}
