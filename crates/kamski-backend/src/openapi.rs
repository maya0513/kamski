//! OpenAPI 3.1 generation from declarations (spec B-30/B-31): the
//! declaration-derived skeleton plus every framework response the
//! dispatcher can actually answer for that declaration, with error
//! bodies in their real shape.

use std::collections::BTreeMap;

use kamski_core::DeclarationError;
use kamski_validation::{Map, Schema, Value};
use serde_json::json;

use crate::openapi_more::error_response;
use crate::types::Auth;
use crate::{Endpoint, Router};

impl Router {
    /// Generate the OpenAPI document. A schema without a description
    /// anywhere it is needed is an error naming the endpoint.
    pub fn openapi(&self, title: &str, version: &str) -> Result<Value, DeclarationError> {
        let mut paths: BTreeMap<String, Map<String, Value>> = BTreeMap::new();
        let mut schemes: Map<String, Value> = Map::new();
        for endpoint in &self.endpoints {
            let allow_methods: Vec<&str> = self
                .endpoints
                .iter()
                .filter(|other| {
                    other.path == endpoint.path
                        && match (&endpoint.cors, &other.cors) {
                            (Some(mine), Some(theirs)) => {
                                mine.is_wildcard()
                                    || theirs.is_wildcard()
                                    || mine
                                        .origins
                                        .iter()
                                        .any(|origin| theirs.origins.contains(origin))
                            }
                            _ => false,
                        }
                })
                .map(|other| other.method.as_str())
                .collect();
            let operation = endpoint.operation(&mut schemes, &allow_methods)?;
            let path = openapi_path(&endpoint.path);
            paths
                .entry(path)
                .or_default()
                .insert(endpoint.method.as_str().to_ascii_lowercase(), operation);
        }
        // Generated preflight operations where CORS is declared and
        // no explicit OPTIONS endpoint owns the path (spec B-31).
        let mut cors_paths: Vec<String> = Vec::new();
        for endpoint in &self.endpoints {
            if endpoint.cors.is_some() {
                let path = openapi_path(&endpoint.path);
                if !cors_paths.contains(&path) {
                    cors_paths.push(path);
                }
            }
        }
        for path in cors_paths {
            if let Some(operations) = paths.get_mut(&path)
                && !operations.contains_key("options")
            {
                operations.insert(
                    "options".to_string(),
                    json!({
                        "summary": "CORS preflight",
                        "responses": {
                            "204": { "description": "Preflight accepted" },
                            "403": error_response("cors_forbidden"),
                        }
                    }),
                );
            }
        }
        let mut document = Map::new();
        document.insert("openapi".to_string(), json!("3.1.0"));
        document.insert(
            "info".to_string(),
            json!({ "title": title, "version": version }),
        );
        if let Some(site) = &self.site {
            document.insert("servers".to_string(), json!([{ "url": site.origin() }]));
        }
        document.insert(
            "paths".to_string(),
            Value::Object(
                paths
                    .into_iter()
                    .map(|(path, operations)| (path, Value::Object(operations)))
                    .collect(),
            ),
        );
        if !schemes.is_empty() {
            document.insert(
                "components".to_string(),
                json!({ "securitySchemes": Value::Object(schemes) }),
            );
        }
        Ok(Value::Object(document))
    }
}

fn openapi_path(path: &str) -> String {
    path.split('/')
        .map(|segment| {
            if let Some(inner) = segment.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
                let name = inner.strip_prefix("...").unwrap_or(inner);
                format!("{{{name}}}")
            } else {
                segment.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("/")
}

impl Endpoint {
    pub(crate) fn json_schema(
        &self,
        position: &str,
        schema: &Schema,
    ) -> Result<Value, DeclarationError> {
        schema.json_schema().ok_or_else(|| {
            DeclarationError(format!(
                "endpoint {} {}: {position} contains a schema without a \
                 description, so no OpenAPI schema can be generated; declare it \
                 with described schemas",
                self.method_name, self.path
            ))
        })
    }

    fn operation(
        &self,
        schemes: &mut Map<String, Value>,
        allow_methods: &[&str],
    ) -> Result<Value, DeclarationError> {
        let mut operation = Map::new();
        let mut parameters: Vec<Value> = Vec::new();
        if let Some(Schema::Object(fields)) = &self.params {
            for (name, schema) in fields {
                let rest = self.pattern.rest_names().contains(&name.as_str());
                let mut parameter = json!({
                    "name": name,
                    "in": "path",
                    "required": true,
                    "schema": self.json_schema("input.params", schema)?,
                });
                if rest {
                    parameter["x-kamski-rest"] = json!(true);
                }
                parameters.push(parameter);
            }
        }
        if let Some(Schema::Object(fields)) = &self.query {
            for (name, schema) in fields {
                parameters.push(json!({
                    "name": name,
                    "in": "query",
                    "required": !schema.accepts_undefined(),
                    "schema": self.json_schema("input.query", schema)?,
                }));
            }
        }
        if let Some(Schema::Object(fields)) = &self.headers {
            for (name, schema) in fields {
                parameters.push(json!({
                    "name": name.to_ascii_lowercase(),
                    "in": "header",
                    "required": !schema.accepts_undefined(),
                    "schema": self.json_schema("input.headers", schema)?,
                }));
            }
        }
        if let Some(webhook) = &self.webhook {
            parameters.push(json!({
                "name": webhook.signature_header,
                "in": "header",
                "required": true,
                "schema": { "type": "string" },
            }));
        }
        if self.idempotency.is_some() {
            parameters.push(json!({
                "name": "idempotency-key",
                "in": "header",
                "required": true,
                "schema": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 512,
                    "pattern": "^[!-~]{1,512}$",
                },
            }));
        }
        if !parameters.is_empty() {
            operation.insert("parameters".to_string(), Value::Array(parameters));
        }
        if let Some(body) = &self.body {
            let media_type = match &self.webhook {
                Some(webhook) => webhook.content_type.clone(),
                None => self.body_kind.media_type().to_string(),
            };
            operation.insert(
                "requestBody".to_string(),
                json!({
                    "required": true,
                    "content": {
                        media_type: { "schema": self.json_schema("input.body", body)? }
                    }
                }),
            );
        }

        let mut responses: Map<String, Value> = Map::new();
        responses.insert(self.status.to_string(), self.success_response()?);
        for error in &self.errors {
            let mut response = json!({
                "description": format!("declared error {}", error.status),
                "content": {
                    "application/json": {
                        "schema": self.json_schema("declared error output", &error.schema)?
                    }
                }
            });
            if !error.headers.is_empty() || self.idempotency.is_some() {
                let mut headers = self.header_objects(&error.headers)?;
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
                response["headers"] = headers;
            }
            responses.insert(error.status.to_string(), response);
        }
        self.framework_responses(&mut responses);
        operation.insert("responses".to_string(), Value::Object(responses));

        // Security from requirement capabilities and the webhook seam.
        let mut security: Vec<Value> = Vec::new();
        if let Auth::Requires(requirements) = &self.auth {
            let mut requirement_object = Map::new();
            for requirement in requirements {
                for capability in requirement.provides() {
                    let (scheme_name, scheme) = match capability.name {
                        "session" => (
                            "session",
                            json!({
                                "type": "apiKey",
                                "in": "cookie",
                                "name": "kamski_session",
                            }),
                        ),
                        "csrf" => (
                            "csrf",
                            json!({
                                "type": "apiKey",
                                "in": "header",
                                "name": "x-csrf-token",
                            }),
                        ),
                        _ => continue,
                    };
                    if let Some(existing) = schemes.get(scheme_name)
                        && existing != &scheme
                    {
                        return Err(DeclarationError(format!(
                            "endpoint {} {}: security scheme {scheme_name:?} is \
                             derived two different ways; rename one capability",
                            self.method_name, self.path
                        )));
                    }
                    schemes.insert(scheme_name.to_string(), scheme);
                    requirement_object.insert(scheme_name.to_string(), json!([]));
                }
            }
            if !requirement_object.is_empty() {
                security.push(Value::Object(requirement_object));
            }
        }
        if let Some(webhook) = &self.webhook {
            schemes.insert(
                "webhookSignature".to_string(),
                json!({
                    "type": "apiKey",
                    "in": "header",
                    "name": webhook.signature_header,
                }),
            );
            security.push(json!({ "webhookSignature": [] }));
            operation.insert(
                "x-kamski-webhook".to_string(),
                json!({
                    "contentType": webhook.content_type,
                    "signatureHeader": webhook.signature_header,
                }),
            );
        }
        if !security.is_empty() {
            operation.insert("security".to_string(), Value::Array(security));
        }
        if let Some(cors) = &self.cors {
            operation.insert(
                "x-kamski-cors".to_string(),
                json!({
                    "origins": cors.origins,
                    "credentials": cors.credentials,
                    "exposeHeaders": cors.expose_headers,
                    "maxAge": cors.max_age,
                    "allowHeaders": self.derived_request_headers(),
                    "allowMethods": allow_methods,
                }),
            );
        }
        if let Some(idempotency) = &self.idempotency {
            operation.insert(
                "x-kamski-idempotency".to_string(),
                json!({
                    "header": "Idempotency-Key",
                    "scope": "endpoint+principal",
                    "retainPendingMs": idempotency.retain_pending_ms,
                    "retainCompletedMs": idempotency.retain_completed_ms,
                    "maxStoredResponseBytes": idempotency.max_stored_response_bytes,
                    "storeScope": idempotency.store.scope().as_str(),
                }),
            );
        }
        if !self.rate_limits.is_empty() {
            let limits: Vec<Value> = self
                .rate_limits
                .iter()
                .map(|limit| {
                    let mut object = Map::new();
                    object.insert("limit".to_string(), json!(limit.limit));
                    object.insert("windowSeconds".to_string(), json!(limit.window_seconds));
                    object.insert("counting".to_string(), json!(limit.counting.as_str()));
                    object.insert("key".to_string(), json!(limit.key.kind_name()));
                    if let Some(on_missing_ip) = limit.on_missing_ip {
                        object.insert("onMissingIp".to_string(), json!(on_missing_ip.as_str()));
                    }
                    object.insert("resetOnSuccess".to_string(), json!(limit.reset_on_success));
                    object.insert(
                        "storeScope".to_string(),
                        json!(limit.store.scope().as_str()),
                    );
                    Value::Object(object)
                })
                .collect();
            operation.insert("x-kamski-rate-limits".to_string(), Value::Array(limits));
        }
        Ok(Value::Object(operation))
    }
}
