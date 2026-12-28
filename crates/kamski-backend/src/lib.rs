//! Backend endpoint declarations and dispatch for kamski (Rust core).
//!
//! An endpoint declares its method, path, input, output, and
//! authentication; dangerous or inert combinations are declaration
//! errors naming the place, the cause, and the fix (spec section 2).
//! The dispatch order is fixed in `dispatch` and in the specification
//! (B-46): health, CORS preflight, actual-request CORS, body cap,
//! webhook verification, socket upgrade, requirements, media type,
//! input validation, the idempotency replay check, the rate-limit
//! gate, the idempotency claim, handler, output validation, and the
//! failure/reset and completion accounting after it.
//!
//! Declarations read back as plain data through
//! `Endpoint::declaration` / `Router::declarations` (spec B-53),
//! so generated clients never re-declare the same metadata. A
//! store an endpoint or requirement depends on declares its scope
//! beside the endpoint, and a multi-process transport refuses a
//! process-scope store at registration (B-50). Jobs dedupe and
//! overlap claims can be plugged into an external
//! `JobDedupeStore` for cross-process guarantees (B-42/B-44), and
//! `testing` carries the cookie-jar test client and jobs harness
//! (B-45).

mod body;
mod builder;
mod builder_build;
mod cors;
mod cron;
mod declare;
mod declare_headers;
mod declare_more;
mod declare_output;
mod deferred;
mod dispatch;
mod dispatch_cookies;
mod dispatch_finish;
mod dispatch_guard;
mod dispatch_input;
mod hash;
mod hooks;
mod idempotency;
mod idempotency_gate;
mod introspect;
mod jobs;
mod openapi;
mod openapi_more;
mod output;
mod pagination;
mod producer;
mod queue;
mod queue_dedupe;
mod queue_enqueue;
mod queue_fire;
mod queue_run;
mod rate_gate;
mod rate_limit;
mod site_env;
mod testing;
mod testing_jobs;
mod transport;
mod types;

use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use kamski_core::{DeclarationError, Method, Resolved, RoutePattern};
use kamski_validation::Schema;

pub use builder::EndpointBuilder;
pub use cron::CronExpr;
pub use deferred::{Deferred, bind_deferred};
pub use hooks::{
    DispatchContext, ErrorEvent, Health, MemorySink, ObservabilitySink, RequestSnapshot, SinkEvent,
    client_ip_bucket, normalize_client_ip,
};
pub use idempotency::EndpointIdempotency;
pub use introspect::{
    AuthInfo, BodyInfo, CapabilityInfo, EndpointDeclaration, IdempotencyInfo, OutputInfo,
    RateLimitInfo, RateLimitKeyKind, RequirementInfo, WebhookInfo,
};
pub use jobs::{
    CatchUp, DelayPolicy, Delivery, JobContext, JobDecl, JobError, JobIdempotency, Jobs, Overlap,
    PayloadMismatch, Schedule,
};
pub use output::{SocketDirection, validate_socket_message};
pub use pagination::{
    Page, Pagination, extra_page_numbers, paginate, paginate_query, paginated_output,
    pagination_query,
};
pub use producer::{
    DedupingProducer, EnqueueOptions, EnqueueResult, JobProducer, WrappedProducer,
    wrap_job_producer,
};
pub use queue::{DeadLetter, FireResult, JobRunOutcome, MemoryQueue, MemoryQueueBounds};
pub use rate_limit::{OnMissingIp, RateCounting, RateLimit, RateLimitKey, RateLimitKeyInfo};
pub use site_env::{EnvDecl, EnvKind, EnvValues, EnvVar, Site, absolute_site_url, resolve_site};
pub use testing::{TestClient, TestRequest, TestResponse};
pub use testing_jobs::JobsHarness;
pub use transport::{StoreScopeDeclaration, TransportDeclaration, TransportScope};
pub use types::{
    Auth, BodyKind, Cors, CsvColumn, CsvOutput, DeclaredError, HandlerResult, Input, Output,
    ResponseHeader, SocketOutput, SseEvent, SseOutput, Webhook, WebhookVerify,
};

pub const DEFAULT_MAX_BODY_BYTES: usize = 1024 * 1024;
const ALLOWED_METHODS: &str = "GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE";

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
    pub(crate) body_kind: BodyKind,
    pub(crate) headers: Option<Schema>,
    pub(crate) output: Output,
    pub(crate) status: u16,
    pub(crate) errors: Vec<DeclaredError>,
    pub(crate) response_headers: Vec<ResponseHeader>,
    pub(crate) auth: Auth,
    pub(crate) max_body_bytes: usize,
    pub(crate) cors: Option<Cors>,
    pub(crate) webhook: Option<Webhook>,
    pub(crate) requirement_headers: Vec<String>,
    pub(crate) rate_limits: Vec<RateLimit>,
    pub(crate) idempotency: Option<EndpointIdempotency>,
    pub(crate) store_scopes: Vec<StoreScopeDeclaration>,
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
pub struct Router {
    pub(crate) endpoints: Vec<Endpoint>,
    pub(crate) hooks: hooks::Hooks,
    pub(crate) sink: Option<Arc<dyn ObservabilitySink>>,
    pub(crate) health: Option<Health>,
    pub(crate) site: Option<Site>,
    pub(crate) shutdown: Arc<AtomicBool>,
    pub(crate) request_id_generator: Option<Arc<dyn Fn() -> String + Send + Sync>>,
    pub(crate) transport: Option<TransportDeclaration>,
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
                "endpoint {} {} is registered twice; remove one registration so \
                 routing does not depend on which copy wins",
                endpoint.method_name, endpoint.path
            )));
        }
        if let Some(health) = &self.health
            && (endpoint.pattern.match_path(&health.liveness_path).is_some()
                || endpoint
                    .pattern
                    .match_path(&health.readiness_path)
                    .is_some())
        {
            return Err(DeclarationError(format!(
                "endpoint {} {} collides with a health path; health answers \
                 before endpoints, so move one of them",
                endpoint.method_name, endpoint.path
            )));
        }
        if let Some(transport) = &self.transport {
            transport::check_endpoint_transport(&endpoint, transport)?;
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

    pub fn on_request<F>(&mut self, hook: F)
    where
        F: Fn(&RequestSnapshot) + Send + Sync + 'static,
    {
        self.hooks.on_request = Some(Arc::new(hook));
    }

    pub fn on_response<F>(&mut self, hook: F)
    where
        F: Fn(&RequestSnapshot, &kamski_core::Response) + Send + Sync + 'static,
    {
        self.hooks.on_response = Some(Arc::new(hook));
    }

    /// Report handler/requirement panics, response validation
    /// failures, webhook verification exceptions, and dropped SSE
    /// events (spec B-36). Hook exceptions are swallowed.
    pub fn on_error<F>(&mut self, hook: F)
    where
        F: Fn(&ErrorEvent) + Send + Sync + 'static,
    {
        self.hooks.on_error = Some(Arc::new(hook));
    }

    pub fn observability(&mut self, sink: Arc<dyn ObservabilitySink>) {
        self.sink = Some(sink);
    }

    pub fn health(&mut self, health: Health) -> Result<(), DeclarationError> {
        for path in [&health.liveness_path, &health.readiness_path] {
            if !path.starts_with('/') || path.contains(['?', '#']) {
                return Err(DeclarationError(format!(
                    "health path {path:?} is not an absolute path; declare health \
                     paths such as \"/health/live\""
                )));
            }
            if self
                .endpoints
                .iter()
                .any(|e| e.pattern.match_path(path).is_some())
            {
                return Err(DeclarationError(format!(
                    "health path {path:?} collides with a registered endpoint; \
                     health answers before endpoints, so move one of them"
                )));
            }
        }
        if health.liveness_path == health.readiness_path {
            return Err(DeclarationError(
                "liveness and readiness share one health path; declare two paths \
                 so liveness can stay up while readiness falls"
                    .into(),
            ));
        }
        let mut names: Vec<&str> = Vec::new();
        for (name, _) in &health.checks {
            if name.is_empty() || names.contains(&name.as_str()) {
                return Err(DeclarationError(format!(
                    "readiness check {name:?} is empty or declared twice; name \
                     each check once"
                )));
            }
            names.push(name);
        }
        self.health = Some(health);
        Ok(())
    }

    /// The declared site origin, used for OpenAPI `servers` and
    /// available to app code (spec B-34).
    pub fn site(&mut self, site: Site) {
        self.site = Some(site);
    }

    pub fn site_origin(&self) -> Option<&Site> {
        self.site.as_ref()
    }

    /// Begin shutdown: readiness falls, liveness stays (spec B-38).
    /// Draining in-flight work belongs to the transport.
    pub fn begin_shutdown(&self) {
        self.shutdown
            .store(true, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn is_shutting_down(&self) -> bool {
        self.shutdown.load(std::sync::atomic::Ordering::SeqCst)
    }

    pub fn request_id_generator<F>(&mut self, generator: F)
    where
        F: Fn() -> String + Send + Sync + 'static,
    {
        self.request_id_generator = Some(Arc::new(generator));
    }
}
