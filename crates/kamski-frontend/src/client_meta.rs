//! Endpoint declaration metadata for client generation, and the
//! schema-description -> TypeScript type rendering it uses.
//!
//! This input type exists because the backend crate's public API
//! does not yet expose declaration introspection: `Endpoint` offers
//! only `method_name()` and `path()`, with no access to input/output
//! schemas, declared errors, response headers, auth kind, body kind,
//! or idempotency. Until backend grows that introspection (the
//! remaining task recorded in the spec), the caller assembles
//! [`EndpointMeta`] from the same declarations it registered, and
//! generation is a pure function of it.

use crate::declaration_error;
use kamski_core::{DeclarationError, Method};
use kamski_validation::Schema;

#[derive(Clone, Debug)]
pub enum BodyMeta {
    Json(Schema),
    Multipart(Schema),
    Form(Schema),
}

impl BodyMeta {
    pub fn schema(&self) -> &Schema {
        match self {
            BodyMeta::Json(schema) | BodyMeta::Multipart(schema) | BodyMeta::Form(schema) => schema,
        }
    }
}

/// Output shapes the generated client can carry. SSE and socket
/// outputs are streaming and explicitly out of scope for generation.
#[derive(Clone, Debug)]
pub enum OutputMeta {
    Json(Schema),
    NoContent,
    /// Body is a `Blob`.
    Raw,
    /// Body is the CSV text.
    Csv,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResponseHeaderMeta {
    pub name: String,
    pub required: bool,
}

impl ResponseHeaderMeta {
    pub fn new(name: &str) -> ResponseHeaderMeta {
        ResponseHeaderMeta {
            name: name.to_ascii_lowercase(),
            required: false,
        }
    }

    pub fn required(name: &str) -> ResponseHeaderMeta {
        ResponseHeaderMeta {
            name: name.to_ascii_lowercase(),
            required: true,
        }
    }
}

#[derive(Clone, Debug)]
pub struct DeclaredErrorMeta {
    pub status: u16,
    pub schema: Schema,
    pub headers: Vec<ResponseHeaderMeta>,
}

impl DeclaredErrorMeta {
    pub fn new(status: u16, schema: Schema) -> DeclaredErrorMeta {
        DeclaredErrorMeta {
            status,
            schema,
            headers: Vec::new(),
        }
    }
}

/// What the client must do about authentication. Session cookies ride
/// the browser's own cookie jar (`credentials: "same-origin"`); CSRF
/// additionally sends the token header on unsafe methods.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ClientAuth {
    Public,
    Session,
    SessionCsrf,
}

#[derive(Clone, Debug)]
pub struct EndpointMeta {
    /// Client function name, camelCase identifier.
    pub name: String,
    pub method: Method,
    /// Route pattern, e.g. `/articles/[slug]` or `/files/[...path]`.
    pub path: String,
    pub params: Option<Schema>,
    pub query: Option<Schema>,
    pub headers: Option<Schema>,
    pub body: Option<BodyMeta>,
    pub output: OutputMeta,
    /// Declared success status.
    pub status: u16,
    pub errors: Vec<DeclaredErrorMeta>,
    pub response_headers: Vec<ResponseHeaderMeta>,
    pub auth: ClientAuth,
    /// The endpoint declares idempotency; the client sends an
    /// `Idempotency-Key` (caller-supplied or generated) per call.
    pub idempotency: bool,
}

impl EndpointMeta {
    pub fn new(name: &str, method: Method, path: &str, output: OutputMeta) -> EndpointMeta {
        EndpointMeta {
            name: name.to_string(),
            method,
            path: path.to_string(),
            params: None,
            query: None,
            headers: None,
            body: None,
            output,
            status: 200,
            errors: Vec::new(),
            response_headers: Vec::new(),
            auth: ClientAuth::Public,
            idempotency: false,
        }
    }

    pub(crate) fn is_safe_method(&self) -> bool {
        matches!(self.method, Method::Get | Method::Head | Method::Options)
    }
}

#[derive(Clone, Debug)]
pub struct ClientGenOptions {
    pub csrf_header: String,
    pub csrf_cookie: String,
}

impl Default for ClientGenOptions {
    fn default() -> ClientGenOptions {
        ClientGenOptions {
            csrf_header: "x-csrf-token".to_string(),
            csrf_cookie: "kamski_csrf".to_string(),
        }
    }
}

/// Path placeholders: `(name, is_rest)` in order.
pub(crate) fn path_placeholders(path: &str) -> Vec<(String, bool)> {
    path.split('/')
        .filter_map(|segment| {
            if let Some(rest) = segment
                .strip_prefix("[...")
                .and_then(|s| s.strip_suffix(']'))
            {
                Some((rest.to_string(), true))
            } else {
                segment
                    .strip_prefix('[')
                    .and_then(|s| s.strip_suffix(']'))
                    .map(|name| (name.to_string(), false))
            }
        })
        .collect()
}

pub(crate) fn validate_meta(meta: &EndpointMeta) -> Result<(), DeclarationError> {
    let at = |message: String| declaration_error(format!("endpoint {:?}: {message}", meta.name));
    if !valid_client_name(&meta.name) {
        return Err(at(
            "client name is not a camelCase identifier; name the endpoint \
             like \"createOrder\""
                .to_string(),
        ));
    }
    if !meta.path.starts_with('/') || meta.path.chars().any(char::is_control) {
        return Err(at(format!(
            "path {:?} is not an absolute route pattern",
            meta.path
        )));
    }
    if !(200..300).contains(&meta.status) || meta.status == 205 {
        return Err(at(format!(
            "success status {} is not a usable 2xx status",
            meta.status
        )));
    }
    match &meta.output {
        OutputMeta::Json(_) if meta.status == 204 => {
            return Err(at("a JSON output cannot declare status 204; declare \
                 NoContent for a bodyless answer"
                .to_string()));
        }
        OutputMeta::NoContent => {}
        _ if meta.method == Method::Head => {
            return Err(at(
                "a HEAD endpoint must declare NoContent output".to_string()
            ));
        }
        _ => {}
    }
    if meta.body.is_some() && matches!(meta.method, Method::Get | Method::Head) {
        return Err(at(format!(
            "{} endpoints carry no body; drop the body declaration",
            meta.method.as_str()
        )));
    }
    if meta.idempotency && meta.is_safe_method() {
        return Err(at("idempotency is declared on a safe method; the server \
             refuses that combination"
            .to_string()));
    }
    if meta.auth == ClientAuth::SessionCsrf && meta.is_safe_method() {
        return Err(at(
            "CSRF is declared on a safe method, which sends no token; \
             declare Session or drop the CSRF requirement"
                .to_string(),
        ));
    }
    let placeholders = path_placeholders(&meta.path);
    match (&meta.params, placeholders.is_empty()) {
        (None, false) => {
            return Err(at(format!(
                "path {:?} binds params {placeholders:?} but no params \
                 schema is declared",
                meta.path
            )));
        }
        (Some(schema), _) => {
            let fields = object_fields(schema)
                .ok_or_else(|| at("params schema is not an object schema".to_string()))?;
            for (name, is_rest) in &placeholders {
                let Some((_, field)) = fields.iter().find(|(known, _)| known == name) else {
                    return Err(at(format!(
                        "params schema has no field {name:?} for the path \
                         placeholder"
                    )));
                };
                if *is_rest && !field.is_string_array() {
                    return Err(at(format!(
                        "rest param {name:?} must be an array of \
                         string-like values"
                    )));
                }
                if !*is_rest && !field.is_string_like() {
                    return Err(at(format!("param {name:?} must be string-like")));
                }
            }
            for (name, _) in fields {
                if !placeholders.iter().any(|(known, _)| known == name) {
                    return Err(at(format!(
                        "params field {name:?} does not appear in path {:?}",
                        meta.path
                    )));
                }
            }
        }
        (None, true) => {}
    }
    for (label, schema) in [("query", &meta.query), ("headers", &meta.headers)] {
        if let Some(schema) = schema
            && object_fields(schema).is_none()
        {
            return Err(at(format!("{label} schema is not an object schema")));
        }
    }
    if let Some(body) = &meta.body
        && matches!(body, BodyMeta::Multipart(_) | BodyMeta::Form(_))
        && object_fields(body.schema()).is_none()
    {
        return Err(at(
            "multipart/form body schema is not an object schema".to_string()
        ));
    }
    let mut error_statuses: Vec<u16> = Vec::new();
    for error in &meta.errors {
        if !(400..600).contains(&error.status) {
            return Err(at(format!(
                "declared error status {} is outside 400-599",
                error.status
            )));
        }
        if error.status == meta.status || error_statuses.contains(&error.status) {
            return Err(at(format!(
                "declared error status {} duplicates the success status \
                 or another declared error",
                error.status
            )));
        }
        error_statuses.push(error.status);
    }
    // Every schema must be described, or no type can be generated.
    let mut schemas: Vec<(&str, &Schema)> = Vec::new();
    if let Some(schema) = &meta.params {
        schemas.push(("params", schema));
    }
    if let Some(schema) = &meta.query {
        schemas.push(("query", schema));
    }
    if let Some(schema) = &meta.headers {
        schemas.push(("headers", schema));
    }
    if let Some(body) = &meta.body {
        schemas.push(("body", body.schema()));
    }
    if let OutputMeta::Json(schema) = &meta.output {
        schemas.push(("output", schema));
    }
    for error in &meta.errors {
        schemas.push(("declared error", &error.schema));
    }
    for (label, schema) in schemas {
        if schema.description().is_none() {
            return Err(at(format!(
                "{label} schema has no description, so no client type \
                 can be generated; declare it with described schemas"
            )));
        }
    }
    Ok(())
}

pub(crate) fn object_fields(schema: &Schema) -> Option<&[(String, Schema)]> {
    schema.object_fields()
}

fn valid_client_name(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_lowercase())
        && chars.all(|c| c.is_ascii_alphanumeric())
}
