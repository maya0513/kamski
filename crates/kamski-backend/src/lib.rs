mod declare;
mod dispatch;

use declare::{check_errors, check_params, check_status};

use kamski_core::{
    DeclarationError, Method, Requirement, Resolved, RoutePattern, check_requirement_dependencies,
};
use kamski_validation::{Schema, Value};

pub const DEFAULT_MAX_BODY_BYTES: usize = 1024 * 1024;
const ALLOWED_METHODS: &str = "GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE";

pub enum Auth {
    Public,
    Requires(Vec<Box<dyn Requirement>>),
}

pub enum Output {
    Schema(Schema),
    NoContent,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Input {
    pub params: Value,
    pub query: Value,
    pub body: Value,
    pub headers: Value,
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
}

/// A handler is retained by the router and called concurrently from
/// many threads, so it must be `Fn + Send + Sync + 'static`.
type Handler = Box<dyn Fn(&Input, &Resolved) -> HandlerResult + Send + Sync>;

pub struct Endpoint {
    pub(crate) method: Method,
    pub(crate) method_name: String,
    pub(crate) path: String,
    pub(crate) pattern: RoutePattern,
    pub(crate) params: Option<Schema>,
    pub(crate) query: Option<Schema>,
    pub(crate) body: Option<Schema>,
    pub(crate) headers: Option<Schema>,
    pub(crate) output: Output,
    pub(crate) status: u16,
    pub(crate) errors: Vec<(u16, Schema)>,
    pub(crate) auth: Auth,
    pub(crate) max_body_bytes: usize,
    pub(crate) handler: Handler,
}

impl Endpoint {
    pub fn builder() -> EndpointBuilder {
        EndpointBuilder::default()
    }

    pub fn method_name(&self) -> &str {
        &self.method_name
    }

    pub fn path(&self) -> &str {
        &self.path
    }
}

#[derive(Default)]
pub struct EndpointBuilder {
    method: Option<String>,
    path: Option<String>,
    params: Option<Schema>,
    query: Option<Schema>,
    body: Option<Schema>,
    headers: Option<Schema>,
    output: Option<Output>,
    status: Option<u16>,
    errors: Vec<(u16, Schema)>,
    auth: Option<Auth>,
    max_body_bytes: Option<usize>,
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

    pub fn body(mut self, schema: Schema) -> Self {
        self.body = Some(schema);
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

    pub fn status(mut self, status: u16) -> Self {
        self.status = Some(status);
        self
    }

    pub fn error(mut self, status: u16, schema: Schema) -> Self {
        self.errors.push((status, schema));
        self
    }

    pub fn errors(mut self, errors: Vec<(u16, Schema)>) -> Self {
        self.errors.extend(errors);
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
        let fail = |message: String| DeclarationError(format!("endpoint {label}: {message}"));

        let method_raw = self.method.ok_or_else(|| {
            fail(format!(
                "method is not declared; declare one of {ALLOWED_METHODS}"
            ))
        })?;
        let method = Method::parse(&method_raw).ok_or_else(|| {
            fail(format!(
                "method {method_raw:?} is not allowed; declare one of {ALLOWED_METHODS}"
            ))
        })?;
        let path = self.path.ok_or_else(|| {
            fail("path is not declared; declare a path such as \"/api/bookings\"".into())
        })?;
        let pattern = RoutePattern::parse(&path)
            .map_err(|e| fail(format!("path is invalid ({e}); fix the path pattern")))?;

        let auth = self.auth.ok_or_else(|| {
            fail(
                "auth is not declared; declare public access explicitly or list the \
                 requirements that must resolve before the handler runs"
                    .into(),
            )
        })?;
        if let Auth::Requires(requirements) = &auth
            && requirements.is_empty()
        {
            return Err(fail(
                "auth requires an empty list of requirements; declare public access \
                 explicitly or list at least one requirement"
                    .into(),
            ));
        }
        if let Auth::Requires(requirements) = &auth {
            check_requirement_dependencies(&format!("endpoint {label}"), requirements)?;
        }

        let output = self.output.ok_or_else(|| {
            fail("output is not declared; declare an output schema or a no-content output".into())
        })?;
        let status = check_status(&label, method, &output, self.status)?;
        check_errors(&label, status, &self.errors)?;
        check_params(&label, &pattern, self.params.as_ref())?;

        Ok(Endpoint {
            method,
            method_name: method_raw.to_ascii_uppercase(),
            path,
            pattern,
            params: self.params,
            query: self.query,
            body: self.body,
            headers: self.headers,
            output,
            status,
            errors: self.errors,
            auth,
            max_body_bytes: self.max_body_bytes.unwrap_or(DEFAULT_MAX_BODY_BYTES),
            handler: Box::new(handler),
        })
    }
}

#[derive(Default)]
pub struct Router {
    endpoints: Vec<Endpoint>,
}

impl Router {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&mut self, endpoint: Endpoint) -> Result<(), DeclarationError> {
        if self
            .endpoints
            .iter()
            .any(|e| e.method == endpoint.method && e.path == endpoint.path)
        {
            return Err(DeclarationError(format!(
                "endpoint {} {} is registered twice; remove one registration so routing \
                 does not depend on which copy wins",
                endpoint.method_name, endpoint.path
            )));
        }
        self.endpoints.push(endpoint);
        // Route order is specificity order (static > parameter > rest,
        // segment by segment), not registration order; the sort is
        // stable, so equally specific routes keep registration order
        // as the tie-break (spec B-02).
        self.endpoints
            .sort_by(|a, b| a.pattern.specificity_cmp(&b.pattern));
        Ok(())
    }
}
