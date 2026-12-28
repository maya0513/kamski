//! Client generation input: a backend endpoint declaration plus
//! the client function name the generator gives it (spec B-53).
//!
//! There is no parallel metadata declaration to keep in sync: the
//! caller hands [`crate::generate_client`] the
//! `kamski_backend::EndpointDeclaration` values read back from the
//! registered endpoints (`Endpoint::declaration` /
//! `Router::declarations`), each paired with its client name, and
//! the internal [`EndpointMeta`] form is derived from the
//! declaration alone. The name is the one fact the declaration
//! does not carry, so it is the one fact the caller supplies.
//! Outputs the generated client cannot carry (SSE, socket) and
//! webhook endpoints (the signing secret belongs on the server)
//! are declaration errors here, naming the endpoint and the fix,
//! never silently approximated.

use kamski_backend::{EndpointDeclaration, ResponseHeader};
use kamski_core::Method;
use kamski_validation::Schema;

/// One endpoint to generate a client function for: the client
/// function name (camelCase) and the endpoint's declaration as
/// read back from the backend.
#[derive(Clone, Copy, Debug)]
pub struct ClientEndpoint<'a> {
    pub name: &'a str,
    pub declaration: &'a EndpointDeclaration,
}

impl<'a> ClientEndpoint<'a> {
    pub fn new(name: &'a str, declaration: &'a EndpointDeclaration) -> ClientEndpoint<'a> {
        ClientEndpoint { name, declaration }
    }
}

#[derive(Clone, Debug)]
pub struct ClientGenOptions {
    /// Header the CSRF token is sent in. When the endpoint
    /// declaration names its requirement headers, this must be
    /// one of them; a mismatch is a declaration error rather than
    /// a client that sends the token where the server never
    /// looks.
    pub csrf_header: String,
    /// Cookie the CSRF token is read from when the caller does
    /// not supply `options.csrfToken` in the generated client.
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

/// The internal form generation consumes, derived from one
/// declaration by the conversion in `client_convert`. Not public: a hand-assembled
/// copy beside the endpoint is exactly the drift the declaration
/// introspection exists to remove.
#[derive(Clone, Debug)]
pub(crate) struct EndpointMeta {
    pub(crate) name: String,
    pub(crate) method: Method,
    pub(crate) path: String,
    pub(crate) params: Option<Schema>,
    pub(crate) query: Option<Schema>,
    pub(crate) headers: Option<Schema>,
    pub(crate) body: Option<BodyMeta>,
    pub(crate) output: OutputMeta,
    pub(crate) status: u16,
    pub(crate) errors: Vec<DeclaredErrorMeta>,
    pub(crate) response_headers: Vec<ResponseHeaderMeta>,
    pub(crate) auth: ClientAuth,
    pub(crate) idempotency: bool,
    /// Fetch credentials mode: the declared CORS mode when the
    /// endpoint declares CORS (`include` credentialed, `omit`
    /// not), `same-origin` otherwise.
    pub(crate) credentials: &'static str,
}

impl EndpointMeta {
    pub(crate) fn is_safe_method(&self) -> bool {
        matches!(self.method, Method::Get | Method::Head | Method::Options)
    }
}

#[derive(Clone, Debug)]
pub(crate) enum BodyMeta {
    Json(Schema),
    Multipart(Schema),
    Form(Schema),
}

impl BodyMeta {
    pub(crate) fn schema(&self) -> &Schema {
        match self {
            BodyMeta::Json(schema) | BodyMeta::Multipart(schema) | BodyMeta::Form(schema) => schema,
        }
    }
}

/// Output shapes the generated client can carry.
#[derive(Clone, Debug)]
pub(crate) enum OutputMeta {
    Json(Schema),
    NoContent,
    /// Body is a `Blob`.
    Raw,
    /// Body is the CSV text.
    Csv,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ResponseHeaderMeta {
    pub(crate) name: String,
    pub(crate) required: bool,
}

impl From<&ResponseHeader> for ResponseHeaderMeta {
    fn from(header: &ResponseHeader) -> ResponseHeaderMeta {
        ResponseHeaderMeta {
            name: header.name.to_ascii_lowercase(),
            required: header.required,
        }
    }
}

#[derive(Clone, Debug)]
pub(crate) struct DeclaredErrorMeta {
    pub(crate) status: u16,
    pub(crate) schema: Schema,
    pub(crate) headers: Vec<ResponseHeaderMeta>,
}

/// What the client must do about authentication, from the
/// declaration's auth capabilities: a `csrf` capability sends the
/// token header on unsafe methods, a `session` capability rides
/// the browser's cookie jar, anything else needs no client-side
/// auth work (declared headers are the caller's input).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ClientAuth {
    Public,
    Session,
    SessionCsrf,
}
