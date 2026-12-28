//! The endpoint builder: declaration entry point. The checks run in
//! `builder_build` when the handler is supplied.

use kamski_core::Requirement;
use kamski_validation::Schema;

use crate::idempotency::EndpointIdempotency;
use crate::rate_limit::RateLimit;
use crate::transport::StoreScopeDeclaration;
use crate::types::{
    Auth, BodyKind, Cors, CsvOutput, DeclaredError, Output, ResponseHeader, SocketOutput,
    SseOutput, Webhook,
};

#[derive(Default)]
pub struct EndpointBuilder {
    pub(crate) method: Option<String>,
    pub(crate) path: Option<String>,
    pub(crate) params: Option<Schema>,
    pub(crate) query: Option<Schema>,
    pub(crate) body: Option<Schema>,
    pub(crate) body_kind: Option<BodyKind>,
    pub(crate) headers: Option<Schema>,
    pub(crate) output: Option<Output>,
    pub(crate) status: Option<u16>,
    pub(crate) errors: Vec<DeclaredError>,
    pub(crate) response_headers: Vec<ResponseHeader>,
    pub(crate) auth: Option<Auth>,
    pub(crate) max_body_bytes: Option<usize>,
    pub(crate) cors: Option<Cors>,
    pub(crate) webhook: Option<Webhook>,
    pub(crate) requirement_headers: Vec<String>,
    pub(crate) rate_limits: Vec<RateLimit>,
    pub(crate) idempotency: Option<EndpointIdempotency>,
    pub(crate) store_scopes: Vec<StoreScopeDeclaration>,
}

impl EndpointBuilder {
    pub fn method(mut self, method: &str) -> Self {
        self.method = Some(method.to_string());
        self
    }

    pub fn path(mut self, path: &str) -> Self {
        self.path = Some(path.to_string());
        self
    }

    pub fn params(mut self, schema: Schema) -> Self {
        self.params = Some(schema);
        self
    }

    pub fn query(mut self, schema: Schema) -> Self {
        self.query = Some(schema);
        self
    }

    /// A JSON body (spec B-05: no coerce, no file, described only).
    pub fn body(mut self, schema: Schema) -> Self {
        self.body = Some(schema);
        self.body_kind = Some(BodyKind::Json);
        self
    }

    /// A `multipart/form-data` body: an object schema whose fields
    /// arrive as strings, coerced values, arrays, or files (B-11).
    pub fn body_multipart(mut self, schema: Schema) -> Self {
        self.body = Some(schema);
        self.body_kind = Some(BodyKind::Multipart);
        self
    }

    /// An `application/x-www-form-urlencoded` body: an object schema
    /// whose fields arrive as strings (coerce and arrays work).
    pub fn body_form(mut self, schema: Schema) -> Self {
        self.body = Some(schema);
        self.body_kind = Some(BodyKind::Form);
        self
    }

    pub fn headers(mut self, schema: Schema) -> Self {
        self.headers = Some(schema);
        self
    }

    pub fn output(mut self, schema: Schema) -> Self {
        self.output = Some(Output::Schema(schema));
        self
    }

    pub fn output_no_content(mut self) -> Self {
        self.output = Some(Output::NoContent);
        self
    }

    pub fn output_raw(mut self, media_types: Vec<&str>) -> Self {
        self.output = Some(Output::Raw(
            media_types.into_iter().map(str::to_string).collect(),
        ));
        self
    }

    pub fn output_csv(mut self, csv: CsvOutput) -> Self {
        self.output = Some(Output::Csv(csv));
        self
    }

    pub fn output_sse(mut self, sse: SseOutput) -> Self {
        self.output = Some(Output::Sse(sse));
        self
    }

    pub fn output_socket(mut self, socket: SocketOutput) -> Self {
        self.output = Some(Output::Socket(socket));
        self
    }

    pub fn status(mut self, status: u16) -> Self {
        self.status = Some(status);
        self
    }

    pub fn error(mut self, status: u16, schema: Schema) -> Self {
        self.errors.push(DeclaredError {
            status,
            schema,
            headers: Vec::new(),
        });
        self
    }

    pub fn error_with_headers(
        mut self,
        status: u16,
        schema: Schema,
        headers: Vec<ResponseHeader>,
    ) -> Self {
        self.errors.push(DeclaredError {
            status,
            schema,
            headers,
        });
        self
    }

    pub fn errors(mut self, errors: Vec<(u16, Schema)>) -> Self {
        self.errors
            .extend(errors.into_iter().map(|(status, schema)| DeclaredError {
                status,
                schema,
                headers: Vec::new(),
            }));
        self
    }

    /// Declare a response header the handler may send (spec B-06).
    pub fn response_header(mut self, header: ResponseHeader) -> Self {
        self.response_headers.push(header);
        self
    }

    pub fn response_headers(mut self, headers: Vec<ResponseHeader>) -> Self {
        self.response_headers.extend(headers);
        self
    }

    pub fn auth(mut self, auth: Auth) -> Self {
        self.auth = Some(auth);
        self
    }

    pub fn public(self) -> Self {
        self.auth(Auth::Public)
    }

    pub fn requires(self, requirements: Vec<Box<dyn Requirement>>) -> Self {
        self.auth(Auth::Requires(requirements))
    }

    pub fn max_body_bytes(mut self, max_body_bytes: usize) -> Self {
        self.max_body_bytes = Some(max_body_bytes);
        self
    }

    pub fn cors(mut self, cors: Cors) -> Self {
        self.cors = Some(cors);
        self
    }

    pub fn webhook(mut self, webhook: Webhook) -> Self {
        self.webhook = Some(webhook);
        self
    }

    /// Header names the declared requirements read, so CORS can
    /// derive them into `Access-Control-Allow-Headers` (spec B-26).
    /// The requirement trait itself carries no header declaration.
    pub fn requirement_headers(mut self, names: Vec<&str>) -> Self {
        self.requirement_headers = names
            .into_iter()
            .map(|name| name.to_ascii_lowercase())
            .collect();
        self
    }

    /// Declare one rate limit (spec B-17). Several limits on one
    /// endpoint are independent buckets, all checked every request.
    pub fn rate_limit(mut self, limit: RateLimit) -> Self {
        self.rate_limits.push(limit);
        self
    }

    pub fn rate_limits(mut self, limits: Vec<RateLimit>) -> Self {
        self.rate_limits.extend(limits);
        self
    }

    /// Declare endpoint idempotency (spec B-20): the client sends an
    /// `Idempotency-Key`, and a repeat with the same key and input
    /// replays the stored response instead of running the handler.
    pub fn idempotency(mut self, idempotency: EndpointIdempotency) -> Self {
        self.idempotency = Some(idempotency);
        self
    }

    /// Declare the scope of a store the endpoint or one of its
    /// requirements depends on (spec B-50), so a multi-process
    /// transport refuses a process-scope store at registration. A
    /// requirement providing the `session` capability must declare
    /// its session store this way; rate-limit and idempotency
    /// stores carry their scope in their own declarations.
    pub fn store_scopes(mut self, declarations: Vec<StoreScopeDeclaration>) -> Self {
        self.store_scopes.extend(declarations);
        self
    }
}
