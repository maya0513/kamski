//! Declaration value types shared by the builder, dispatch, and OpenAPI
//! generation (spec section 2).

use std::sync::Arc;

use kamski_core::Requirement;
use kamski_validation::{Schema, Value};

pub enum Auth {
    Public,
    Requires(Vec<Box<dyn Requirement>>),
}

/// How the request body arrives. The kind decides the accepted
/// content-type, the parsing, and which schemas may be placed in the
/// body (spec B-05/B-11/B-24).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BodyKind {
    Json,
    Multipart,
    Form,
    /// `text/plain`, only beside a webhook declaration (spec B-24).
    Text,
}

impl BodyKind {
    pub(crate) fn media_type(self) -> &'static str {
        match self {
            BodyKind::Json => "application/json",
            BodyKind::Multipart => "multipart/form-data",
            BodyKind::Form => "application/x-www-form-urlencoded",
            BodyKind::Text => "text/plain",
        }
    }
}

/// One declared response header (spec B-06). The schema validates the
/// header value as a string; `required` makes a missing header a 500.
#[derive(Clone, Debug)]
pub struct ResponseHeader {
    pub name: String,
    pub schema: Schema,
    pub required: bool,
}

impl ResponseHeader {
    pub fn new(name: &str, schema: Schema) -> ResponseHeader {
        ResponseHeader {
            name: name.to_ascii_lowercase(),
            schema,
            required: false,
        }
    }

    pub fn required(name: &str, schema: Schema) -> ResponseHeader {
        ResponseHeader {
            required: true,
            ..ResponseHeader::new(name, schema)
        }
    }
}

/// A declared error response: status, body schema, and the headers the
/// handler may (or must) send with it (spec B-06).
#[derive(Clone, Debug)]
pub struct DeclaredError {
    pub status: u16,
    pub schema: Schema,
    pub headers: Vec<ResponseHeader>,
}

pub(crate) type CsvExtract = Arc<dyn Fn(&Value) -> Value + Send + Sync>;

#[derive(Clone)]
pub struct CsvColumn {
    pub name: String,
    pub(crate) extract: Option<CsvExtract>,
}

impl std::fmt::Debug for CsvColumn {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CsvColumn")
            .field("name", &self.name)
            .field("extract", &self.extract.is_some())
            .finish()
    }
}

impl CsvColumn {
    /// A column read from the row object's field of the same name.
    pub fn field(name: &str) -> CsvColumn {
        CsvColumn {
            name: name.to_string(),
            extract: None,
        }
    }

    /// A column computed from the row value.
    pub fn extract<F>(name: &str, extract: F) -> CsvColumn
    where
        F: Fn(&Value) -> Value + Send + Sync + 'static,
    {
        CsvColumn {
            name: name.to_string(),
            extract: Some(Arc::new(extract)),
        }
    }
}

#[derive(Clone, Debug)]
pub struct CsvOutput {
    pub columns: Vec<CsvColumn>,
    pub filename: String,
}

#[derive(Clone, Debug)]
pub struct SseOutput {
    /// Event name to payload schema, in declaration order.
    pub events: Vec<(String, Schema)>,
    /// Payload schema of the reserved `error` event, sent when the
    /// stream itself fails (spec B-15).
    pub error_schema: Option<Schema>,
}

#[derive(Clone, Debug)]
pub struct SocketOutput {
    pub client_messages: Schema,
    pub server_messages: Schema,
}

pub enum Output {
    Schema(Schema),
    NoContent,
    /// Raw bytes under one of the declared media types (spec B-13).
    Raw(Vec<String>),
    Csv(CsvOutput),
    Sse(SseOutput),
    Socket(SocketOutput),
}

impl Output {
    pub(crate) fn kind_name(&self) -> &'static str {
        match self {
            Output::Schema(_) => "schema",
            Output::NoContent => "no-content",
            Output::Raw(_) => "raw",
            Output::Csv(_) => "CSV",
            Output::Sse(_) => "SSE",
            Output::Socket(_) => "socket",
        }
    }
}

/// Endpoint CORS declaration (spec B-26). Allowed methods and headers
/// are derived from the declarations, never declared here; the struct
/// has no field for them, so naming one is a compile error in Rust
/// where the declaration language rejects the unknown field.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cors {
    pub origins: Vec<String>,
    pub credentials: bool,
    pub expose_headers: Vec<String>,
    pub max_age: Option<u32>,
}

impl Cors {
    pub fn new(origins: Vec<&str>) -> Cors {
        Cors {
            origins: origins.into_iter().map(str::to_string).collect(),
            credentials: false,
            expose_headers: Vec::new(),
            max_age: None,
        }
    }

    pub fn credentials(mut self, credentials: bool) -> Cors {
        self.credentials = credentials;
        self
    }

    pub fn expose_headers(mut self, headers: Vec<&str>) -> Cors {
        self.expose_headers = headers
            .into_iter()
            .map(|h| h.to_ascii_lowercase())
            .collect();
        self
    }

    pub fn max_age(mut self, seconds: u32) -> Cors {
        self.max_age = Some(seconds);
        self
    }

    pub(crate) fn is_wildcard(&self) -> bool {
        self.origins.len() == 1 && self.origins[0] == "*"
    }

    pub(crate) fn allows(&self, origin: &str) -> bool {
        self.is_wildcard() || self.origins.iter().any(|o| o == origin)
    }
}

/// What a webhook verify callback receives (spec B-24): the exact raw
/// bytes, the signature header value, a copy of the request headers,
/// and the transport context (client IP, request id).
pub struct WebhookVerify<'a> {
    pub raw_body: &'a [u8],
    pub signature: &'a str,
    pub headers: Vec<(String, String)>,
    pub client_ip: Option<&'a str>,
    pub request_id: &'a str,
}

/// Signed-webhook seam (spec B-24/B-25). The framework owns the order
/// raw bytes -> verify -> media type -> parse/validate -> handler.
pub struct Webhook {
    pub content_type: String,
    pub signature_header: String,
    pub(crate) verify: Box<dyn Fn(&WebhookVerify<'_>) -> bool + Send + Sync>,
}

impl Webhook {
    pub fn new<F>(content_type: &str, signature_header: &str, verify: F) -> Webhook
    where
        F: Fn(&WebhookVerify<'_>) -> bool + Send + Sync + 'static,
    {
        Webhook {
            content_type: content_type.trim().to_ascii_lowercase(),
            signature_header: signature_header.to_ascii_lowercase(),
            verify: Box::new(verify),
        }
    }
}

/// One SSE event as the handler produced it, before validation
/// (spec B-15). `id`/`retry` are values so a wrongly typed one can be
/// dropped with an onError report instead of failing the stream.
#[derive(Clone, Debug, PartialEq)]
pub struct SseEvent {
    pub event: String,
    pub id: Option<Value>,
    pub retry: Option<Value>,
    pub data: Option<Value>,
}

impl SseEvent {
    pub fn new(event: &str, data: Value) -> SseEvent {
        SseEvent {
            event: event.to_string(),
            id: None,
            retry: None,
            data: Some(data),
        }
    }

    pub fn id(mut self, id: Value) -> SseEvent {
        self.id = Some(id);
        self
    }

    pub fn retry(mut self, retry: Value) -> SseEvent {
        self.retry = Some(retry);
        self
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Input {
    pub params: Value,
    pub query: Value,
    pub body: Value,
    pub headers: Value,
    /// Normalized client IP supplied by the transport, if any
    /// (spec B-18). Forwarding headers are never consulted.
    pub client_ip: Option<String>,
    pub request_id: String,
}

pub enum HandlerResult {
    Value(Value),
    WithResponse {
        value: Option<Value>,
        headers: Vec<(String, String)>,
        set_cookies: Vec<String>,
    },
    Error {
        status: u16,
        body: Value,
        headers: Vec<(String, String)>,
        set_cookies: Vec<String>,
    },
    Raw {
        content_type: String,
        body: Vec<u8>,
        headers: Vec<(String, String)>,
        set_cookies: Vec<String>,
    },
    Csv {
        rows: Vec<Value>,
        headers: Vec<(String, String)>,
        set_cookies: Vec<String>,
    },
    Sse {
        events: Vec<SseEvent>,
        /// Set when the stream itself failed; answered with the
        /// declared `error` event when one is declared (spec B-15).
        stream_error: Option<Value>,
        headers: Vec<(String, String)>,
        set_cookies: Vec<String>,
    },
    /// Accept a validated socket upgrade (spec B-16). The frame codec
    /// and the handshake accept value belong to the transport.
    SocketAccept {
        headers: Vec<(String, String)>,
        set_cookies: Vec<String>,
    },
}

impl HandlerResult {
    pub fn value(value: Value) -> Self {
        HandlerResult::Value(value)
    }

    pub fn no_content() -> Self {
        HandlerResult::WithResponse {
            value: None,
            headers: Vec::new(),
            set_cookies: Vec::new(),
        }
    }

    pub fn with_cookies(value: Value, set_cookies: Vec<String>) -> Self {
        HandlerResult::WithResponse {
            value: Some(value),
            headers: Vec::new(),
            set_cookies,
        }
    }

    pub fn with_headers(value: Value, headers: Vec<(String, String)>) -> Self {
        HandlerResult::WithResponse {
            value: Some(value),
            headers,
            set_cookies: Vec::new(),
        }
    }

    pub fn error(status: u16, body: Value) -> Self {
        HandlerResult::Error {
            status,
            body,
            headers: Vec::new(),
            set_cookies: Vec::new(),
        }
    }

    pub fn error_with_headers(status: u16, body: Value, headers: Vec<(String, String)>) -> Self {
        HandlerResult::Error {
            status,
            body,
            headers,
            set_cookies: Vec::new(),
        }
    }

    pub fn raw(content_type: &str, body: Vec<u8>) -> Self {
        HandlerResult::Raw {
            content_type: content_type.to_string(),
            body,
            headers: Vec::new(),
            set_cookies: Vec::new(),
        }
    }

    pub fn csv(rows: Vec<Value>) -> Self {
        HandlerResult::Csv {
            rows,
            headers: Vec::new(),
            set_cookies: Vec::new(),
        }
    }

    pub fn sse(events: Vec<SseEvent>) -> Self {
        HandlerResult::Sse {
            events,
            stream_error: None,
            headers: Vec::new(),
            set_cookies: Vec::new(),
        }
    }

    pub fn socket_accept() -> Self {
        HandlerResult::SocketAccept {
            headers: Vec::new(),
            set_cookies: Vec::new(),
        }
    }
}
