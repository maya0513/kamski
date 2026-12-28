//! Output rendering: declared-header enforcement (spec B-06), raw
//! media types (B-13), CSV with formula-injection defense (B-14),
//! SSE event encoding (B-15), and socket message validation (B-16).

use kamski_core::Response;
use kamski_validation::{Issue, Schema, Value, validate};

use crate::body::parse_media_type;
use crate::declare::valid_header_name;
use crate::types::{CsvOutput, ResponseHeader, SocketOutput, SseEvent, SseOutput};

/// Framework headers a handler may send without declaring them: they
/// describe the framework's own mechanics, not the app contract
/// (spec B-06). `set-cookie` travels through its own channel.
const UNDECLARED_ALLOWED: [&str; 3] = ["retry-after", "www-authenticate", "x-request-id"];

/// Check handler headers against the declaration and attach them.
/// `None` is a response-validation failure (500): an undeclared or
/// duplicated header, an invalid value, a value its schema rejects,
/// or a missing required header.
pub(crate) fn attach_declared(
    response: &mut Response,
    declared: &[ResponseHeader],
    headers: Vec<(String, String)>,
    set_cookies: Vec<String>,
) -> Option<()> {
    let mut seen: Vec<String> = Vec::new();
    for (name, value) in headers {
        let lower = name.to_ascii_lowercase();
        if !valid_header_name(&lower)
            || value.chars().any(|c| c.is_control() && c != '\t')
            || seen.contains(&lower)
        {
            return None;
        }
        seen.push(lower.clone());
        if lower == "set-cookie" {
            response.headers.push((lower, value));
            continue;
        }
        match declared.iter().find(|h| h.name == lower) {
            Some(header) => {
                validate(&header.schema, &Value::String(value.clone())).ok()?;
                response.headers.push((lower, value));
            }
            None if UNDECLARED_ALLOWED.contains(&lower.as_str()) => {
                response.headers.push((lower, value));
            }
            None => return None,
        }
    }
    for header in declared {
        if header.required && !seen.contains(&header.name) {
            return None;
        }
    }
    for cookie in set_cookies {
        if cookie.chars().any(|c| c.is_control() && c != '\t') {
            return None;
        }
        response.headers.push(("set-cookie".to_string(), cookie));
    }
    Some(())
}

/// Whether a handler's raw content type is one of the declared media
/// types: essences must match and every declared parameter must be
/// present with the same value (spec B-13).
pub(crate) fn raw_media_type_allowed(declared: &[String], actual: &str) -> bool {
    let Ok(actual) = parse_media_type(actual) else {
        return false;
    };
    declared.iter().any(|declared| {
        parse_media_type(declared).is_ok_and(|declared| {
            declared.essence == actual.essence
                && declared.params.iter().all(|(name, value)| {
                    actual
                        .param(name)
                        .is_some_and(|actual| actual.eq_ignore_ascii_case(value))
                })
        })
    })
}

fn csv_cell(value: &Value) -> Option<String> {
    let text = match value {
        Value::Null => String::new(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => {
            // Formula injection: a spreadsheet would run a cell whose
            // text starts with one of these as a formula; a leading
            // apostrophe keeps it text (spec B-14).
            if s.starts_with(['=', '+', '-', '@', '\t', '\r']) {
                format!("'{s}")
            } else {
                s.clone()
            }
        }
        Value::Array(_) | Value::Object(_) => return None,
    };
    if text.contains([',', '"', '\n', '\r']) {
        Some(format!("\"{}\"", text.replace('"', "\"\"")))
    } else {
        Some(text)
    }
}

/// Render CSV rows under the declaration. `None` fails closed: a row
/// that is not an object for field columns, or a cell that is not a
/// scalar (spec B-14).
pub(crate) fn render_csv(decl: &CsvOutput, rows: &[Value]) -> Option<String> {
    let mut out = String::new();
    let header: Vec<String> = decl
        .columns
        .iter()
        .map(|column| csv_cell(&Value::String(column.name.clone())))
        .collect::<Option<Vec<_>>>()?;
    out.push_str(&header.join(","));
    out.push('\n');
    for row in rows {
        let mut cells = Vec::with_capacity(decl.columns.len());
        for column in &decl.columns {
            let value = match &column.extract {
                Some(extract) => extract(row),
                None => row.get(&column.name).cloned().unwrap_or(Value::Null),
            };
            if column.extract.is_none() && !row.is_object() {
                return None;
            }
            cells.push(csv_cell(&value)?);
        }
        out.push_str(&cells.join(","));
        out.push('\n');
    }
    Some(out)
}

/// `Content-Disposition` for a CSV filename: an ASCII fallback plus
/// the RFC 5987 form when the name is not plain ASCII (spec B-14).
pub(crate) fn content_disposition(filename: &str) -> String {
    if filename.is_ascii() {
        return format!("attachment; filename=\"{filename}\"");
    }
    let fallback: String = filename
        .chars()
        .map(|c| if c.is_ascii() { c } else { '_' })
        .collect();
    let mut encoded = String::new();
    for byte in filename.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    format!("attachment; filename=\"{fallback}\"; filename*=UTF-8''{encoded}")
}

/// Encode SSE events under the declaration (spec B-15). An event that
/// is undeclared, fails its payload schema, or carries a wrongly
/// typed id/retry is dropped and reported through `on_drop`; the
/// stream continues with the rest. An absent payload for an optional
/// schema is `data: null`.
pub(crate) fn encode_sse(
    decl: &SseOutput,
    events: &[SseEvent],
    stream_error: Option<&Value>,
    on_drop: &mut dyn FnMut(String),
) -> String {
    let mut out = String::new();
    for event in events {
        match encode_event(decl, event) {
            Ok(text) => out.push_str(&text),
            Err(reason) => on_drop(reason),
        }
    }
    if let Some(error) = stream_error
        && let Some(schema) = &decl.error_schema
    {
        match validate(schema, error) {
            Ok(validated) => {
                out.push_str("event: error\n");
                push_data(&mut out, &validated);
                out.push('\n');
            }
            Err(_) => on_drop("stream error payload failed its declared schema".to_string()),
        }
    }
    out
}

fn encode_event(decl: &SseOutput, event: &SseEvent) -> Result<String, String> {
    let Some((_, schema)) = decl.events.iter().find(|(name, _)| name == &event.event) else {
        return Err(format!("undeclared SSE event {:?}", event.event));
    };
    let mut out = format!("event: {}\n", event.event);
    if let Some(id) = &event.id {
        let Some(id) = id.as_str() else {
            return Err(format!("SSE event {:?} id is not a string", event.event));
        };
        if id.chars().any(|c| c.is_control()) {
            return Err(format!(
                "SSE event {:?} id carries a control character",
                event.event
            ));
        }
        out.push_str(&format!("id: {id}\n"));
    }
    if let Some(retry) = &event.retry {
        let Some(retry) = retry.as_u64() else {
            return Err(format!(
                "SSE event {:?} retry is not a non-negative integer",
                event.event
            ));
        };
        out.push_str(&format!("retry: {retry}\n"));
    }
    let data = match &event.data {
        Some(data) => validate(schema, data)
            .map_err(|_| format!("SSE event {:?} payload failed its schema", event.event))?,
        None if schema.accepts_undefined() => Value::Null,
        None => {
            return Err(format!(
                "SSE event {:?} payload is missing and its schema is not optional",
                event.event
            ));
        }
    };
    push_data(&mut out, &data);
    out.push('\n');
    Ok(out)
}

fn push_data(out: &mut String, data: &Value) {
    let text = data.to_string();
    if text.is_empty() {
        out.push_str("data: \n");
        return;
    }
    for line in text.split('\n') {
        out.push_str("data: ");
        out.push_str(line);
        out.push('\n');
    }
}

/// Which direction a socket message travels (spec B-16).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SocketDirection {
    FromClient,
    ToClient,
}

/// Validate one socket message against the declared schema for its
/// direction. The transport calls this for every frame it decodes;
/// the frame codec itself is outside the core (spec B-16, Q-08).
pub fn validate_socket_message(
    decl: &SocketOutput,
    direction: SocketDirection,
    message: &Value,
) -> Result<Value, Vec<Issue>> {
    let schema: &Schema = match direction {
        SocketDirection::FromClient => &decl.client_messages,
        SocketDirection::ToClient => &decl.server_messages,
    };
    validate(schema, message)
}
