//! Declaration checks for CORS (spec B-26/B-29), webhook (B-24/B-25),
//! and output kinds (B-13..B-16).

use kamski_core::{DeclarationError, Method};
use kamski_validation::Schema;

use crate::declare::{fail, valid_header_name};
use crate::types::{Auth, BodyKind, Cors, DeclaredError, Output, ResponseHeader, Webhook};

/// Parse a serialized http(s) origin (spec B-26/B-34): scheme, host,
/// and a non-default port when needed, with no path. Returns the
/// normalized origin.
pub(crate) fn parse_origin(raw: &str) -> Result<String, String> {
    let (scheme, rest) = raw
        .split_once("://")
        .ok_or_else(|| "is not a serialized origin".to_string())?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(format!("scheme {scheme:?} is not http or https"));
    }
    if rest.is_empty() || rest.contains(['/', '?', '#', '@']) || rest.contains(char::is_whitespace)
    {
        return Err("carries a path, query, fragment, or userinfo".to_string());
    }
    // A bracketed IPv6 host contains colons; only a colon after the
    // closing bracket introduces a port.
    let (host, port) = if let Some(close) = rest.find(']') {
        match rest[close + 1..].strip_prefix(':') {
            Some(port) => (&rest[..=close], Some(port)),
            None if close + 1 == rest.len() => (rest, None),
            None => return Err("has trailing characters after the host".to_string()),
        }
    } else {
        match rest.rsplit_once(':') {
            Some((host, port)) => (host, Some(port)),
            None => (rest, None),
        }
    };
    if host.is_empty() {
        return Err("has no host".to_string());
    }
    if host.contains(':') && !host.starts_with('[') {
        return Err("has an unbracketed IPv6 host".to_string());
    }
    let port = match port {
        Some(port) => {
            let port: u32 = port
                .parse()
                .map_err(|_| format!("port {port:?} is not a number"))?;
            if port == 0 || port > 65535 {
                return Err(format!("port {port} is out of range"));
            }
            Some(port)
        }
        None => None,
    };
    let default_port = if scheme == "https" { 443 } else { 80 };
    if port == Some(default_port) {
        return Err(format!(
            "spells out the default port {default_port}, which a serialized origin omits"
        ));
    }
    let host = host.to_ascii_lowercase();
    Ok(match port {
        Some(port) => format!("{scheme}://{host}:{port}"),
        None => format!("{scheme}://{host}"),
    })
}

fn capability_names(auth: &Auth) -> Vec<&'static str> {
    match auth {
        Auth::Public => Vec::new(),
        Auth::Requires(requirements) => requirements
            .iter()
            .flat_map(|r| r.provides().iter().map(|c| c.name))
            .collect(),
    }
}

pub(crate) struct CorsCheck<'a> {
    pub method: Method,
    pub auth: &'a Auth,
    pub output: &'a Output,
    pub response_headers: &'a [ResponseHeader],
    pub errors: &'a [DeclaredError],
    pub webhook: bool,
}

const SAFELISTED_RESPONSE_HEADERS: [&str; 7] = [
    "cache-control",
    "content-language",
    "content-length",
    "content-type",
    "expires",
    "last-modified",
    "pragma",
];

pub(crate) fn check_cors(
    label: &str,
    cors: &mut Cors,
    check: &CorsCheck<'_>,
) -> Result<(), DeclarationError> {
    if check.method == Method::Options {
        return Err(fail(
            label,
            "cors cannot be declared on an OPTIONS endpoint because the framework \
             owns preflight; declare cors on the endpoints preflight asks about"
                .into(),
        ));
    }
    if check.webhook {
        return Err(fail(
            label,
            "cors cannot stand beside webhook: a signed provider delivery is not \
             a browser request; remove one of the declarations"
                .into(),
        ));
    }
    if matches!(check.output, Output::Socket(_)) {
        return Err(fail(
            label,
            "cors cannot stand beside a socket output: a WebSocket upgrade is \
             not a CORS request; remove one of the declarations"
                .into(),
        ));
    }
    if cors.origins.is_empty() {
        return Err(fail(
            label,
            "cors.origins is empty; declare the origins allowed to call this \
             endpoint, or [\"*\"] for any origin without credentials"
                .into(),
        ));
    }
    if cors.is_wildcard() {
        if cors.credentials {
            return Err(fail(
                label,
                "cors credentials cannot stand beside the wildcard origin \"*\"; \
                 name the origins that may send credentials"
                    .into(),
            ));
        }
    } else {
        let mut normalized = Vec::new();
        for origin in &cors.origins {
            match parse_origin(origin) {
                Ok(origin) => {
                    if normalized.contains(&origin) {
                        return Err(fail(
                            label,
                            format!("cors.origins declares {origin:?} twice; keep one entry"),
                        ));
                    }
                    normalized.push(origin);
                }
                Err(cause) => {
                    return Err(fail(
                        label,
                        format!(
                            "cors origin {origin:?} {cause}; declare serialized \
                             origins such as \"https://partner.example\" with no path"
                        ),
                    ));
                }
            }
        }
        cors.origins = normalized;
    }
    if let Some(max_age) = cors.max_age
        && max_age > 86400
    {
        return Err(fail(
            label,
            format!(
                "cors.maxAge {max_age} exceeds 86400 seconds; declare a whole \
                 number of seconds from 0 to 86400"
            ),
        ));
    }
    let capabilities = capability_names(check.auth);
    if capabilities.contains(&"csrf") {
        return Err(fail(
            label,
            "cors cannot stand beside a CSRF requirement: the CSRF check rejects \
             cross-site requests, so every cross-origin call would fail; remove \
             the cors declaration or the CSRF requirement"
                .into(),
        ));
    }
    if capabilities.contains(&"session") && (!cors.credentials || cors.is_wildcard()) {
        return Err(fail(
            label,
            "a session requirement beside cors requires credentials with named \
             origins, because otherwise the browser sends no session cookie and \
             every call answers 401; declare credentials and named origins, or \
             remove the cors declaration"
                .into(),
        ));
    }
    let declared: Vec<&str> = check
        .response_headers
        .iter()
        .chain(check.errors.iter().flat_map(|e| e.headers.iter()))
        .map(|h| h.name.as_str())
        .collect();
    for exposed in &cors.expose_headers {
        if !valid_header_name(exposed) {
            return Err(fail(
                label,
                format!("cors.exposeHeaders entry {exposed:?} is not a valid header name"),
            ));
        }
        if !declared.contains(&exposed.as_str())
            && !SAFELISTED_RESPONSE_HEADERS.contains(&exposed.as_str())
            && exposed != "x-request-id"
            && exposed != "retry-after"
            && exposed != "idempotency-replayed"
        {
            return Err(fail(
                label,
                format!(
                    "cors.exposeHeaders names {exposed:?}, which this endpoint does \
                     not declare as a response or error header; declare the header \
                     first or remove it from exposeHeaders"
                ),
            ));
        }
    }
    for header in check
        .response_headers
        .iter()
        .chain(check.errors.iter().flat_map(|e| e.headers.iter()))
    {
        if header.required
            && !SAFELISTED_RESPONSE_HEADERS.contains(&header.name.as_str())
            && !cors.expose_headers.contains(&header.name)
        {
            return Err(fail(
                label,
                format!(
                    "required response header {:?} is not in cors.exposeHeaders, so \
                     cross-origin callers could not read it; add it to exposeHeaders",
                    header.name
                ),
            ));
        }
    }
    Ok(())
}

pub(crate) struct WebhookCheck<'a> {
    pub method: Method,
    pub auth: &'a Auth,
    pub body_kind: BodyKind,
    pub has_body: bool,
    pub headers: Option<&'a Schema>,
    pub output: &'a Output,
}

pub(crate) fn check_webhook(
    label: &str,
    webhook: &Webhook,
    check: &WebhookCheck<'_>,
) -> Result<BodyKind, DeclarationError> {
    let WebhookCheck {
        method,
        auth,
        body_kind,
        has_body,
        headers,
        output,
    } = *check;
    if !matches!(auth, Auth::Public) {
        return Err(fail(
            label,
            "a webhook endpoint declares public auth because the signature is \
             the authentication; remove the requirements or the webhook declaration"
                .into(),
        ));
    }
    if matches!(method, Method::Get | Method::Head | Method::Options) {
        return Err(fail(
            label,
            "a webhook endpoint cannot use a safe method; declare the method the \
             provider delivers with, such as POST"
                .into(),
        ));
    }
    if body_kind == BodyKind::Multipart {
        return Err(fail(
            label,
            "a webhook endpoint cannot declare a multipart body; declare the \
             provider's media type in the webhook declaration"
                .into(),
        ));
    }
    if !has_body {
        return Err(fail(
            label,
            "a webhook endpoint must declare the payload schema as its body; \
             declare input.body so the verified payload is validated"
                .into(),
        ));
    }
    if matches!(output, Output::Sse(_) | Output::Csv(_) | Output::Socket(_)) {
        return Err(fail(
            label,
            format!(
                "a webhook endpoint cannot declare a {} output; answer the \
                 provider with a schema, raw, or no-content output",
                output.kind_name()
            ),
        ));
    }
    if !valid_header_name(&webhook.signature_header) {
        return Err(fail(
            label,
            format!(
                "webhook signature header {:?} is not a valid header name; \
                 declare the header the provider signs with",
                webhook.signature_header
            ),
        ));
    }
    if let Some(Schema::Object(fields)) = headers
        && fields
            .iter()
            .any(|(name, _)| name.eq_ignore_ascii_case(&webhook.signature_header))
    {
        return Err(fail(
            label,
            format!(
                "input.headers declares the webhook signature header {:?} again; \
                 the framework reads it for verification, so remove it from \
                 input.headers",
                webhook.signature_header
            ),
        ));
    }
    let content_type = webhook.content_type.as_str();
    let kind = if content_type == "application/json"
        || (content_type.starts_with("application/") && content_type.ends_with("+json"))
    {
        BodyKind::Json
    } else if content_type == "application/x-www-form-urlencoded" {
        BodyKind::Form
    } else if content_type == "text/plain" {
        BodyKind::Text
    } else {
        return Err(fail(
            label,
            format!(
                "webhook content type {content_type:?} is not supported; declare \
                 application/json, a +json media type, \
                 application/x-www-form-urlencoded, or text/plain"
            ),
        ));
    };
    Ok(kind)
}
