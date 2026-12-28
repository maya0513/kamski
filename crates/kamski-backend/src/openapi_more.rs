//! Success and framework responses for OpenAPI operations
//! (spec B-31), mirroring what the dispatcher can answer.

use kamski_core::DeclarationError;
use kamski_validation::{Map, Value};
use serde_json::json;

use crate::Endpoint;
use crate::types::{Auth, Output};

impl Endpoint {
    pub(crate) fn header_objects(
        &self,
        headers: &[crate::ResponseHeader],
    ) -> Result<Value, DeclarationError> {
        let mut object = Map::new();
        for header in headers {
            object.insert(
                header.name.clone(),
                json!({
                    "required": header.required,
                    "schema": self.json_schema("response header", &header.schema)?,
                }),
            );
        }
        Ok(Value::Object(object))
    }

    pub(crate) fn success_response(&self) -> Result<Value, DeclarationError> {
        let mut response = Map::new();
        response.insert(
            "description".to_string(),
            json!(match &self.output {
                Output::NoContent => "no content",
                Output::Sse(_) => "event stream",
                Output::Socket(_) => "switching protocols",
                _ => "success",
            }),
        );
        match &self.output {
            Output::Schema(schema) => {
                response.insert(
                    "content".to_string(),
                    json!({
                        "application/json": {
                            "schema": self.json_schema("output", schema)?
                        }
                    }),
                );
            }
            Output::NoContent | Output::Socket(_) => {}
            Output::Raw(media_types) => {
                let mut content = Map::new();
                for media_type in media_types {
                    content.insert(
                        media_type.clone(),
                        json!({ "schema": { "type": "string", "format": "binary" } }),
                    );
                }
                response.insert("content".to_string(), Value::Object(content));
            }
            Output::Csv(_) => {
                response.insert(
                    "content".to_string(),
                    json!({
                        "text/csv": {
                            "schema": { "type": "string" }
                        }
                    }),
                );
            }
            Output::Sse(sse) => {
                let mut events = Map::new();
                for (name, schema) in &sse.events {
                    events.insert(name.clone(), self.json_schema("SSE event", schema)?);
                }
                if let Some(schema) = &sse.error_schema {
                    events.insert("error".to_string(), self.json_schema("SSE error", schema)?);
                }
                response.insert(
                    "content".to_string(),
                    json!({
                        "text/event-stream": {
                            "schema": {
                                "type": "object",
                                "properties": {
                                    "event": { "type": "string" },
                                    "data": {},
                                },
                                "required": ["event", "data"],
                            },
                            "x-kamski-events": Value::Object(events),
                        }
                    }),
                );
            }
        }
        if !self.response_headers.is_empty() || self.idempotency.is_some() {
            let mut headers = self.header_objects(&self.response_headers)?;
            if self.idempotency.is_some()
                && let Value::Object(object) = &mut headers
            {
                object.insert(
                    "idempotency-replayed".to_string(),
                    json!({
                        "required": false,
                        "schema": { "type": "string", "const": "true" },
                    }),
                );
            }
            response.insert("headers".to_string(), headers);
        }
        Ok(Value::Object(response))
    }

    /// Framework responses this declaration can actually produce,
    /// mirroring the dispatcher (spec B-31). Declared errors win a
    /// shared status.
    pub(crate) fn framework_responses(&self, responses: &mut Map<String, Value>) {
        let mut add = |status: u16, response: Value| {
            responses.entry(status.to_string()).or_insert(response);
        };
        let has_input = self.params.is_some()
            || self.query.is_some()
            || self.body.is_some()
            || self.headers.is_some();
        // Every 400 the dispatcher can answer for this declaration,
        // in one response object (spec B-31).
        let mut bad_request: Vec<&str> = Vec::new();
        if has_input {
            bad_request.push("validation_failed");
        }
        if self.webhook.is_some() {
            bad_request.push("webhook_signature_invalid");
        }
        if self.idempotency.is_some() {
            bad_request.push("idempotency_key_required");
            bad_request.push("idempotency_key_invalid");
        } else if !crate::idempotency::declares_idempotency_key_header(self.headers.as_ref()) {
            bad_request.push("idempotency_key_not_declared");
        }
        if bad_request == ["validation_failed"] {
            add(400, validation_response());
        } else if !bad_request.is_empty() {
            let mut properties = Map::new();
            properties.insert(
                "error".to_string(),
                json!({ "type": "string", "enum": bad_request }),
            );
            if bad_request.contains(&"validation_failed") {
                properties.insert(
                    "issues".to_string(),
                    json!({ "type": "array", "items": { "type": "object" } }),
                );
            }
            add(
                400,
                json!({
                    "description": bad_request.join(" / "),
                    "content": {
                        "application/json": {
                            "schema": {
                                "type": "object",
                                "properties": Value::Object(properties),
                                "required": ["error"],
                            }
                        }
                    }
                }),
            );
        }
        if !self.rate_limits.is_empty() {
            let mut response = error_response("rate_limited");
            response["headers"] = json!({
                "retry-after": {
                    "required": true,
                    "schema": { "type": "integer", "minimum": 1 },
                }
            });
            add(429, response);
        }
        if self.idempotency.is_some() {
            add(409, error_response("idempotency_in_progress"));
            add(422, error_response("idempotency_key_reused"));
        }
        if let Auth::Requires(requirements) = &self.auth {
            let capabilities: Vec<&str> = requirements
                .iter()
                .flat_map(|r| r.provides().iter().map(|c| c.name))
                .collect();
            if capabilities.contains(&"session") {
                add(401, error_response("unauthorized"));
            }
            if capabilities.contains(&"csrf") {
                add(403, error_response("csrf_failed"));
            }
        }
        if self.cors.is_some() {
            add(403, error_response("cors_forbidden"));
        }
        if matches!(self.output, Output::Socket(_)) {
            add(403, error_response("socket_origin_forbidden"));
            add(426, error_response("upgrade_required"));
        }
        if self.body.is_some() {
            add(413, error_response("payload_too_large"));
            add(415, error_response("unsupported_media_type"));
        }
        add(404, error_response("not_found"));
        add(500, error_response("internal_error"));
    }
}

pub(crate) fn error_response(code: &str) -> Value {
    json!({
        "description": code,
        "content": {
            "application/json": {
                "schema": {
                    "type": "object",
                    "properties": { "error": { "const": code } },
                    "required": ["error"],
                }
            }
        }
    })
}

pub(crate) fn validation_response() -> Value {
    json!({
        "description": "validation_failed",
        "content": {
            "application/json": {
                "schema": {
                    "type": "object",
                    "properties": {
                        "error": { "const": "validation_failed" },
                        "issues": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "path": { "type": "array" },
                                    "code": { "type": "string" },
                                    "message": { "type": "string" },
                                    "params": { "type": "object" },
                                },
                                "required": ["path", "code", "message", "params"],
                            }
                        }
                    },
                    "required": ["error", "issues"],
                }
            }
        }
    })
}
