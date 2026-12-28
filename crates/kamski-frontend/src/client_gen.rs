//! Generated TypeScript client: a pure function from backend
//! endpoint declarations ([`ClientEndpoint`]) to client source
//! text. The declaration is the only input besides the client
//! function name, so the client cannot drift from the endpoint
//! it calls.
//!
//! Each endpoint becomes one async function returning
//! `{ body, headers }`, where `headers` carries only the declared
//! response headers under lowercased names (required headers typed
//! `string`, the rest `string | undefined`). A declared error status
//! throws `DeclaredApiError` carrying the typed body and its declared
//! headers; any other non-success status throws `ApiError`. CSRF
//! endpoints send the token header (from `options.csrfToken`, else
//! the CSRF cookie) on unsafe methods. Idempotent endpoints send an
//! `Idempotency-Key`: the caller's `input.idempotencyKey`, else
//! `options.idempotencyKey()`, else a generated UUID — one key per
//! call, so a retry that must dedupe passes the same key explicitly.
//! The fetch credentials mode is the declared CORS mode when the
//! endpoint declares CORS, `same-origin` otherwise. SSE/socket
//! outputs and webhook endpoints are refused at conversion.

use crate::client_convert::{endpoint_meta, object_fields};
use crate::client_meta::{
    BodyMeta, ClientAuth, ClientEndpoint, ClientGenOptions, EndpointMeta, OutputMeta,
};
use crate::client_prelude::PRELUDE;
use crate::client_types::{headers_type, property_name, ts_type};
use crate::declaration_error;
use kamski_backend::Router;
use kamski_core::DeclarationError;
use kamski_validation::Schema;

/// Generate the client source for a set of endpoints, in the
/// order given. Duplicate client names are a declaration error.
pub fn generate_client(
    endpoints: &[ClientEndpoint<'_>],
    options: &ClientGenOptions,
) -> Result<String, DeclarationError> {
    let mut metas: Vec<EndpointMeta> = Vec::new();
    for endpoint in endpoints {
        if metas.iter().any(|meta| meta.name == endpoint.name) {
            return Err(declaration_error(format!(
                "two endpoints generate the client function {:?}; rename \
                 one endpoint",
                endpoint.name
            )));
        }
        metas.push(endpoint_meta(endpoint.name, endpoint.declaration, options)?);
    }
    let mut out = String::from(PRELUDE);
    for meta in &metas {
        out.push('\n');
        out.push_str(&generate_endpoint(meta, options));
    }
    Ok(out)
}

/// Generate the client source for every endpoint registered on a
/// router, so no endpoint is silently left out of the client.
/// `names` gives the client function name for each declaration
/// in `Router::declarations` order (dispatch order); a count
/// mismatch is a declaration error. An endpoint the client
/// cannot carry (SSE, socket, webhook) fails the whole
/// generation naming that endpoint — generate from an explicit
/// [`ClientEndpoint`] list to exclude it deliberately.
pub fn generate_client_from_router(
    router: &Router,
    names: &[&str],
    options: &ClientGenOptions,
) -> Result<String, DeclarationError> {
    let declarations = router.declarations();
    if names.len() != declarations.len() {
        return Err(declaration_error(format!(
            "client generation names {} endpoints but the router declares \
             {}; give one client name per declaration, in \
             Router::declarations order, or generate from an explicit \
             ClientEndpoint list",
            names.len(),
            declarations.len()
        )));
    }
    let endpoints: Vec<ClientEndpoint<'_>> = names
        .iter()
        .zip(&declarations)
        .map(|(name, declaration)| ClientEndpoint::new(name, declaration))
        .collect();
    generate_client(&endpoints, options)
}

fn pascal(name: &str) -> String {
    let mut chars = name.chars();
    match chars.next() {
        Some(first) => first.to_ascii_uppercase().to_string() + chars.as_str(),
        None => String::new(),
    }
}

fn input_parts(meta: &EndpointMeta) -> Vec<(&'static str, String, bool)> {
    // (property, type, required)
    let mut parts: Vec<(&'static str, String, bool)> = Vec::new();
    if let Some(schema) = &meta.params {
        parts.push(("params", ts_type(schema), true));
    }
    if let Some(schema) = &meta.query {
        parts.push(("query", ts_type(schema), !all_optional(schema)));
    }
    if let Some(schema) = &meta.headers {
        parts.push(("headers", ts_type(schema), !all_optional(schema)));
    }
    if let Some(body) = &meta.body {
        parts.push(("body", ts_type(body.schema()), true));
    }
    if meta.idempotency {
        parts.push(("idempotencyKey", "string".to_string(), false));
    }
    parts
}

fn all_optional(schema: &Schema) -> bool {
    object_fields(schema)
        .map(|fields| fields.iter().all(|(_, field)| field.accepts_undefined()))
        .unwrap_or(false)
}

fn body_type(meta: &EndpointMeta) -> String {
    match &meta.output {
        OutputMeta::Json(schema) => ts_type(schema),
        OutputMeta::NoContent => "undefined".to_string(),
        OutputMeta::Raw => "Blob".to_string(),
        OutputMeta::Csv => "string".to_string(),
    }
}

fn generate_endpoint(meta: &EndpointMeta, options: &ClientGenOptions) -> String {
    let name = pascal(&meta.name);
    let parts = input_parts(meta);
    let mut out = String::new();
    if !parts.is_empty() {
        let fields = parts
            .iter()
            .map(|(property, ty, required)| {
                format!("  {}{}: {ty};", property, if *required { "" } else { "?" })
            })
            .collect::<Vec<_>>()
            .join("\n");
        out.push_str(&format!(
            "export interface {name}Input {{\n{fields}\n}}\n\n"
        ));
    }
    out.push_str(&format!(
        "export interface {name}Result {{\n  body: {};\n  headers: {};\n}}\n",
        body_type(meta),
        headers_type(&meta.response_headers)
    ));
    if !meta.errors.is_empty() {
        let variants = meta
            .errors
            .iter()
            .map(|error| {
                format!(
                    "DeclaredApiError<{}, {}, {}>",
                    error.status,
                    ts_type(&error.schema),
                    headers_type(&error.headers)
                )
            })
            .collect::<Vec<_>>()
            .join(" | ");
        out.push_str(&format!("\nexport type {name}Error = {variants};\n"));
    }
    let input_param = if parts.is_empty() {
        String::new()
    } else {
        format!("input: {name}Input, ")
    };
    out.push_str(&format!(
        "\nexport async function {}({input_param}options: ClientOptions = {{}}): \
         Promise<{name}Result> {{\n",
        meta.name
    ));
    out.push_str(&generate_body(meta, options));
    out.push_str("}\n");
    out
}

fn generate_body(meta: &EndpointMeta, options: &ClientGenOptions) -> String {
    let mut lines: Vec<String> = Vec::new();
    let path_expr = if meta.params.is_some() {
        format!(
            "buildPath({}, input.params as Record<string, unknown>)",
            js_string(&meta.path)
        )
    } else {
        js_string(&meta.path)
    };
    lines.push(format!("  const path = {path_expr};"));
    if let Some(query) = &meta.query {
        lines.push("  const query = new URLSearchParams();".to_string());
        for (field, _) in object_fields(query).unwrap_or(&[]) {
            lines.push(format!(
                "  appendQuery(query, {}, input.query?.{});",
                js_string(field),
                property_access(field)
            ));
        }
        lines.push(
            "  const queryString = query.toString();\n  \
             const url = `${options.baseUrl ?? \"\"}${path}${queryString ? `?${queryString}` : \"\"}`;"
                .to_string(),
        );
    } else {
        lines.push("  const url = `${options.baseUrl ?? \"\"}${path}`;".to_string());
    }
    lines.push("  const headers = new Headers();".to_string());
    if let Some(headers) = &meta.headers {
        for (field, _) in object_fields(headers).unwrap_or(&[]) {
            lines.push(format!(
                "  if (input.headers?.{access} !== undefined) \
                 headers.set({name}, String(input.headers.{access}));",
                access = property_access(field),
                name = js_string(field),
            ));
        }
    }
    if meta.auth == ClientAuth::SessionCsrf {
        lines.push(format!(
            "  const csrf = options.csrfToken?.() ?? cookieValue({});\n  \
             if (csrf !== undefined) headers.set({}, csrf);",
            js_string(&options.csrf_cookie),
            js_string(&options.csrf_header)
        ));
    }
    if meta.idempotency {
        lines.push(
            "  headers.set(\"idempotency-key\", input.idempotencyKey ?? \
             options.idempotencyKey?.() ?? crypto.randomUUID());"
                .to_string(),
        );
    }
    let body_expr = match &meta.body {
        None => None,
        Some(BodyMeta::Json(_)) => {
            lines.push("  headers.set(\"content-type\", \"application/json\");".to_string());
            Some("JSON.stringify(input.body)".to_string())
        }
        Some(BodyMeta::Multipart(schema)) => {
            lines.push("  const form = new FormData();".to_string());
            for (field, _) in object_fields(schema).unwrap_or(&[]) {
                lines.push(format!(
                    "  appendForm(form, {}, input.body.{});",
                    js_string(field),
                    property_access(field)
                ));
            }
            Some("form".to_string())
        }
        Some(BodyMeta::Form(schema)) => {
            lines.push(
                "  headers.set(\"content-type\", \
                 \"application/x-www-form-urlencoded\");"
                    .to_string(),
            );
            lines.push("  const form = new URLSearchParams();".to_string());
            for (field, _) in object_fields(schema).unwrap_or(&[]) {
                lines.push(format!(
                    "  appendQuery(form, {}, input.body.{});",
                    js_string(field),
                    property_access(field)
                ));
            }
            Some("form.toString()".to_string())
        }
    };
    let fetch_init = match &body_expr {
        Some(body) => format!(
            "{{ method: {}, headers, credentials: {}, body: {body} }}",
            js_string(meta.method.as_str()),
            js_string(meta.credentials)
        ),
        None => format!(
            "{{ method: {}, headers, credentials: {} }}",
            js_string(meta.method.as_str()),
            js_string(meta.credentials)
        ),
    };
    lines.push(format!(
        "  const response = await (options.fetch ?? fetch)(url, {fetch_init});"
    ));
    let success_body = match &meta.output {
        OutputMeta::Json(_) => "await response.json()",
        OutputMeta::NoContent => "undefined",
        OutputMeta::Raw => "await response.blob()",
        OutputMeta::Csv => "await response.text()",
    };
    lines.push(format!(
        "  if (response.status === {}) {{\n    return {{ body: {success_body}, \
         headers: pickHeaders(response, {}) as {}Result[\"headers\"] }};\n  }}",
        meta.status,
        js_string_array(
            &meta
                .response_headers
                .iter()
                .map(|h| &h.name)
                .collect::<Vec<_>>()
        ),
        pascal(&meta.name)
    ));
    for error in &meta.errors {
        lines.push(format!(
            "  if (response.status === {}) {{\n    throw new DeclaredApiError({}, \
             await response.json(), pickHeaders(response, {}));\n  }}",
            error.status,
            error.status,
            js_string_array(&error.headers.iter().map(|h| &h.name).collect::<Vec<_>>())
        ));
    }
    lines.push("  throw new ApiError(response.status, await response.text());".to_string());
    lines.join("\n") + "\n"
}

fn js_string(value: &str) -> String {
    serde_json::to_string(value).expect("a string always serializes")
}

fn js_string_array(values: &[&String]) -> String {
    let items = values
        .iter()
        .map(|value| js_string(value))
        .collect::<Vec<_>>()
        .join(", ");
    format!("[{items}]")
}

fn property_access(name: &str) -> String {
    let rendered = property_name(name, "");
    if rendered.starts_with('"') {
        format!("[{rendered}]")
    } else {
        rendered
    }
}
