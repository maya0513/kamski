//! Building an endpoint: every declaration check runs here, so a
//! dangerous or inert combination fails where it is declared,
//! naming the place, the cause, and the fix (spec X-01).

use crate::declare::{Placement, check_errors, check_params, check_placement, check_status, fail};
use crate::declare_headers::{check_headers_schema, check_response_headers};
use crate::declare_more::{CorsCheck, WebhookCheck, check_cors, check_webhook};
use crate::declare_output::check_output;
use crate::idempotency::{IdempotencyCheck, check_idempotency};
use crate::rate_limit::check_rate_limits;
use crate::transport::check_store_scope_declarations;
use kamski_core::{
    DeclarationError, Method, Resolved, RoutePattern, check_requirement_dependencies,
};
use kamski_validation::Schema;

use crate::builder::EndpointBuilder;
use crate::types::{Auth, BodyKind, HandlerResult, Input};
use crate::{ALLOWED_METHODS, DEFAULT_MAX_BODY_BYTES, Endpoint};

impl EndpointBuilder {
    pub fn build<F>(self, handler: F) -> Result<Endpoint, DeclarationError>
    where
        F: Fn(&Input, &Resolved) -> HandlerResult + Send + Sync + 'static,
    {
        let path = self.path.clone().unwrap_or_else(|| "<missing path>".into());
        let label = format!(
            "{} {}",
            self.method.as_deref().unwrap_or("<missing method>"),
            path
        );
        let method_raw = self.method.ok_or_else(|| {
            fail(
                &label,
                format!("method is not declared; declare one of {ALLOWED_METHODS}"),
            )
        })?;
        let method = Method::parse(&method_raw).ok_or_else(|| {
            fail(
                &label,
                format!("method {method_raw:?} is not allowed; declare one of {ALLOWED_METHODS}"),
            )
        })?;
        let path = self.path.ok_or_else(|| {
            fail(
                &label,
                "path is not declared; declare a path such as \"/api/bookings\"".into(),
            )
        })?;
        let pattern = RoutePattern::parse(&path).map_err(|e| {
            fail(
                &label,
                format!("path is invalid ({e}); fix the path pattern"),
            )
        })?;

        let auth = self.auth.ok_or_else(|| {
            fail(
                &label,
                "auth is not declared; declare public access explicitly or list the \
                 requirements that must resolve before the handler runs"
                    .into(),
            )
        })?;
        if let Auth::Requires(requirements) = &auth {
            if requirements.is_empty() {
                return Err(fail(
                    &label,
                    "auth requires an empty list of requirements; declare public \
                     access explicitly or list at least one requirement"
                        .into(),
                ));
            }
            check_requirement_dependencies(&format!("endpoint {label}"), requirements)?;
        }

        let output = self.output.ok_or_else(|| {
            fail(
                &label,
                "output is not declared; declare an output schema or a no-content output".into(),
            )
        })?;
        let status = check_status(&label, method, &output, self.status)?;
        check_errors(&label, status, &self.errors)?;
        check_params(&label, &pattern, self.params.as_ref())?;
        check_headers_schema(&label, self.headers.as_ref())?;
        if let Some(query) = &self.query {
            if !matches!(query, Schema::Object(_)) {
                return Err(fail(
                    &label,
                    "input.query must be an object schema with one field per query                      parameter; declare it with object(...)"
                        .into(),
                ));
            }
            check_placement(&label, "input.query", query, Placement::StringInput)?;
        }
        check_response_headers(&label, "response", &self.response_headers)?;
        check_output(&label, method, &output, self.body.is_some())?;
        for name in &self.requirement_headers {
            if !crate::declare::valid_header_name(name) {
                return Err(fail(
                    &label,
                    format!(
                        "requirement header {name:?} is not a valid header name; \
                         declare the header names the requirements read"
                    ),
                ));
            }
        }

        // The webhook declaration fixes the body kind from its media
        // type; a body declared with a different kind is inert and
        // therefore an error.
        let mut body_kind = self.body_kind.unwrap_or(BodyKind::Json);
        if let Some(webhook) = &self.webhook {
            let webhook_kind = check_webhook(
                &label,
                webhook,
                &WebhookCheck {
                    method,
                    auth: &auth,
                    body_kind,
                    has_body: self.body.is_some(),
                    headers: self.headers.as_ref(),
                    output: &output,
                },
            )?;
            if self.body_kind.is_some() && body_kind != webhook_kind && body_kind != BodyKind::Json
            {
                return Err(fail(
                    &label,
                    format!(
                        "the body is declared as {} but the webhook media type is \
                         {:?}; declare the body once, with the schema for the \
                         webhook payload",
                        body_kind.media_type(),
                        webhook.content_type
                    ),
                ));
            }
            body_kind = webhook_kind;
        }
        if let Some(body) = &self.body {
            let (position, placement) = match body_kind {
                BodyKind::Json => ("input.body", Placement::JsonBody),
                BodyKind::Multipart => ("input.body", Placement::MultipartBody),
                BodyKind::Form => ("input.body", Placement::FormBody),
                BodyKind::Text => ("input.body", Placement::JsonBody),
            };
            check_placement(&label, position, body, placement)?;
            if matches!(body_kind, BodyKind::Multipart | BodyKind::Form)
                && !matches!(body, Schema::Object(_))
            {
                return Err(fail(
                    &label,
                    format!(
                        "a {} body must be an object schema with one field per \
                         form field; declare it with object(...)",
                        body_kind.media_type()
                    ),
                ));
            }
            if body_kind == BodyKind::Text && !body.is_string_like() {
                return Err(fail(
                    &label,
                    "a text/plain webhook body must declare a string-like schema; \
                     the payload arrives as one string"
                        .into(),
                ));
            }
        }

        let mut cors = self.cors;
        if let Some(cors) = &mut cors {
            check_cors(
                &label,
                cors,
                &CorsCheck {
                    method,
                    auth: &auth,
                    output: &output,
                    response_headers: &self.response_headers,
                    errors: &self.errors,
                    webhook: self.webhook.is_some(),
                },
            )?;
        }

        check_store_scope_declarations(&label, &auth, &self.store_scopes)?;
        let error_statuses: Vec<u16> = self.errors.iter().map(|e| e.status).collect();
        check_rate_limits(
            &label,
            &self.rate_limits,
            &output,
            &auth,
            status,
            &error_statuses,
        )?;
        if let Some(idempotency) = &self.idempotency {
            check_idempotency(
                &label,
                idempotency,
                &IdempotencyCheck {
                    method,
                    output: &output,
                    body_kind,
                    has_body: self.body.is_some(),
                    headers: self.headers.as_ref(),
                    webhook: self.webhook.is_some(),
                    success_status: status,
                    error_statuses: &error_statuses,
                },
            )?;
        }

        Ok(Endpoint {
            method,
            method_name: method_raw.to_ascii_uppercase(),
            path,
            pattern,
            params: self.params,
            query: self.query,
            body: self.body,
            body_kind,
            headers: self.headers,
            output,
            status,
            errors: self.errors,
            response_headers: self.response_headers,
            auth,
            max_body_bytes: self.max_body_bytes.unwrap_or(DEFAULT_MAX_BODY_BYTES),
            cors,
            webhook: self.webhook,
            requirement_headers: self.requirement_headers,
            rate_limits: self.rate_limits,
            idempotency: self.idempotency,
            store_scopes: self.store_scopes,
            handler: Box::new(handler),
        })
    }
}
