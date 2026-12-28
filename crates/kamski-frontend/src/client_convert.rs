//! The declaration -> generation-form conversion (spec B-53):
//! total over the declaration's client-relevant facts, refusing
//! by kind what the generated client cannot carry.

use crate::client_meta::{
    BodyMeta, ClientAuth, ClientGenOptions, DeclaredErrorMeta, EndpointMeta, OutputMeta,
    ResponseHeaderMeta,
};
use crate::declaration_error;
use kamski_backend::{BodyKind, EndpointDeclaration, OutputInfo};
use kamski_core::{DeclarationError, Method};
use kamski_validation::Schema;

/// Derive the generation form from one declaration. The mapping
/// is total over the declaration's client-relevant facts; what
/// the client cannot carry is refused by kind.
pub(crate) fn endpoint_meta(
    name: &str,
    declaration: &EndpointDeclaration,
    options: &ClientGenOptions,
) -> Result<EndpointMeta, DeclarationError> {
    let at = |message: String| {
        declaration_error(format!(
            "endpoint {name:?} ({} {}): {message}",
            declaration.method_name, declaration.path
        ))
    };
    if declaration.webhook.is_some() {
        return Err(at(
            "a webhook endpoint has no generated client function, because \
             the signing secret belongs on the server; exclude it from \
             client generation"
                .to_string(),
        ));
    }
    let body = match &declaration.body {
        None => None,
        Some(body) => Some(match body.kind {
            BodyKind::Json => BodyMeta::Json(body.schema.clone()),
            BodyKind::Multipart => BodyMeta::Multipart(body.schema.clone()),
            BodyKind::Form => BodyMeta::Form(body.schema.clone()),
            BodyKind::Text => {
                return Err(at("a text body is declared only beside a webhook, which \
                     has no generated client function; exclude it from \
                     client generation"
                    .to_string()));
            }
        }),
    };
    let output = match &declaration.output {
        OutputInfo::Schema(schema) => OutputMeta::Json(schema.clone()),
        OutputInfo::NoContent => OutputMeta::NoContent,
        OutputInfo::Raw { .. } => OutputMeta::Raw,
        OutputInfo::Csv { .. } => OutputMeta::Csv,
        streaming @ (OutputInfo::Sse { .. } | OutputInfo::Socket { .. }) => {
            return Err(at(format!(
                "a {} output is streaming and the generated client cannot \
                 carry it; exclude it from client generation and call it \
                 through its streaming client",
                streaming.kind_name()
            )));
        }
    };
    let auth = if declaration.auth.has_csrf() {
        if !declaration.requirement_headers.is_empty()
            && !declaration
                .requirement_headers
                .iter()
                .any(|header| header.eq_ignore_ascii_case(&options.csrf_header))
        {
            return Err(at(format!(
                "the CSRF token header {:?} is not among the declared \
                 requirement headers {:?}; set ClientGenOptions::csrf_header \
                 to the header the requirement reads",
                options.csrf_header, declaration.requirement_headers
            )));
        }
        ClientAuth::SessionCsrf
    } else if declaration.auth.has_session() {
        ClientAuth::Session
    } else {
        ClientAuth::Public
    };
    let meta = EndpointMeta {
        name: name.to_string(),
        method: declaration.method,
        path: declaration.path.clone(),
        params: declaration.params.clone(),
        query: declaration.query.clone(),
        headers: declaration.headers.clone(),
        body,
        output,
        status: declaration.status,
        errors: declaration
            .errors
            .iter()
            .map(|error| DeclaredErrorMeta {
                status: error.status,
                schema: error.schema.clone(),
                headers: error.headers.iter().map(ResponseHeaderMeta::from).collect(),
            })
            .collect(),
        response_headers: declaration
            .response_headers
            .iter()
            .map(ResponseHeaderMeta::from)
            .collect(),
        auth,
        idempotency: declaration.idempotency.is_some(),
        credentials: match &declaration.cors {
            Some(cors) if cors.credentials => "include",
            Some(_) => "omit",
            None => "same-origin",
        },
    };
    validate_meta(&meta)?;
    Ok(meta)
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

/// The declaration invariants generation relies on. The backend
/// builder already enforces most of these; they are checked again
/// here because an `EndpointDeclaration` is plain data a caller
/// can assemble by hand, and generation must refuse a shape it
/// cannot carry rather than emit a broken client.
fn validate_meta(meta: &EndpointMeta) -> Result<(), DeclarationError> {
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
            "a CSRF requirement stands on a safe method, which sends no \
             token; drop the CSRF requirement from the endpoint or \
             exclude it from client generation"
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
