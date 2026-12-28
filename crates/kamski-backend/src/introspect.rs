//! Declaration introspection: read an endpoint's declaration back
//! as plain data (spec B-53).
//!
//! `Endpoint::declaration` and `Router::declarations` expose
//! everything a generated client, an OpenAPI document, or a
//! declaration audit needs — method, path, input and output
//! schemas, declared errors and response headers, auth kind, body
//! kind, idempotency, and rate limits — so a consumer never
//! re-declares the same metadata beside the endpoint it registered
//! (the frontend's client generation previously kept a parallel
//! `EndpointMeta` for exactly this reason). The values are clones
//! of the declaration, never the live stores or callbacks: a key
//! function or principal function is reported by kind only, and a
//! store by its declared scope.

use kamski_core::{Capability, Method};
use kamski_stores::Scope;
use kamski_validation::Schema;

use crate::rate_limit::{OnMissingIp, RateCounting, RateLimitKey};
use crate::transport::StoreScopeDeclaration;
use crate::types::{Auth, BodyKind, Cors, DeclaredError, Output, ResponseHeader};
use crate::{Endpoint, Router};

/// One capability a requirement provides or requires.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CapabilityInfo {
    pub name: String,
    /// The providing instance; `0` in a requirement means any
    /// instance satisfies it.
    pub instance: u64,
}

impl From<Capability> for CapabilityInfo {
    fn from(capability: Capability) -> CapabilityInfo {
        CapabilityInfo {
            name: capability.name.to_string(),
            instance: capability.instance,
        }
    }
}

/// One declared requirement, by name and capabilities.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RequirementInfo {
    pub name: String,
    pub provides: Vec<CapabilityInfo>,
    pub requires: Vec<CapabilityInfo>,
}

/// The endpoint's auth declaration.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AuthInfo {
    Public,
    Requires(Vec<RequirementInfo>),
}

impl AuthInfo {
    /// Whether some requirement provides the `session` capability.
    pub fn has_session(&self) -> bool {
        self.provides("session")
    }

    /// Whether some requirement provides the `csrf` capability, so
    /// a client must send the CSRF token header on unsafe methods.
    pub fn has_csrf(&self) -> bool {
        self.provides("csrf")
    }

    fn provides(&self, capability: &str) -> bool {
        match self {
            AuthInfo::Public => false,
            AuthInfo::Requires(requirements) => requirements
                .iter()
                .any(|r| r.provides.iter().any(|c| c.name == capability)),
        }
    }
}

/// The declared request body: its kind and schema.
#[derive(Clone, Debug)]
pub struct BodyInfo {
    pub kind: BodyKind,
    pub schema: Schema,
}

/// The declared output. Streaming outputs carry their event and
/// message schemas; a generated client that cannot carry them
/// refuses them by kind instead of guessing.
#[derive(Clone, Debug)]
pub enum OutputInfo {
    Schema(Schema),
    NoContent,
    Raw {
        media_types: Vec<String>,
    },
    Csv {
        columns: Vec<String>,
        filename: String,
    },
    Sse {
        events: Vec<(String, Schema)>,
        error_schema: Option<Schema>,
    },
    Socket {
        client_messages: Schema,
        server_messages: Schema,
    },
}

impl OutputInfo {
    pub fn kind_name(&self) -> &'static str {
        match self {
            OutputInfo::Schema(_) => "schema",
            OutputInfo::NoContent => "no-content",
            OutputInfo::Raw { .. } => "raw",
            OutputInfo::Csv { .. } => "csv",
            OutputInfo::Sse { .. } => "sse",
            OutputInfo::Socket { .. } => "socket",
        }
    }
}

/// How a rate limit partitions its buckets, without the key
/// function itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RateLimitKeyKind {
    Default,
    Ip,
    Session,
    Custom,
}

/// One declared rate limit, as data.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RateLimitInfo {
    pub limit: u64,
    pub window_seconds: u64,
    pub counting: RateCounting,
    pub key: RateLimitKeyKind,
    pub reset_on_success: bool,
    pub on_missing_ip: Option<OnMissingIp>,
    pub store_scope: Scope,
}

/// The declared idempotency policy, as data. The principal function
/// is not exposed; a client only needs to know to send the key.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IdempotencyInfo {
    pub retain_pending_ms: u64,
    pub retain_completed_ms: u64,
    pub max_stored_response_bytes: usize,
    pub store_scope: Scope,
}

/// The declared webhook, without the verify callback.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WebhookInfo {
    pub content_type: String,
    pub signature_header: String,
}

/// One endpoint's whole declaration, as plain data.
#[derive(Clone, Debug)]
pub struct EndpointDeclaration {
    pub method: Method,
    pub method_name: String,
    pub path: String,
    pub params: Option<Schema>,
    pub query: Option<Schema>,
    pub headers: Option<Schema>,
    pub body: Option<BodyInfo>,
    pub output: OutputInfo,
    /// The declared success status.
    pub status: u16,
    pub errors: Vec<DeclaredError>,
    pub response_headers: Vec<ResponseHeader>,
    pub auth: AuthInfo,
    /// Header names the requirements read (for example
    /// `x-csrf-token`), as declared for CORS derivation.
    pub requirement_headers: Vec<String>,
    pub store_scopes: Vec<StoreScopeDeclaration>,
    pub max_body_bytes: usize,
    pub cors: Option<Cors>,
    pub webhook: Option<WebhookInfo>,
    pub idempotency: Option<IdempotencyInfo>,
    pub rate_limits: Vec<RateLimitInfo>,
}

impl Endpoint {
    /// This endpoint's declaration as plain data (spec B-53).
    pub fn declaration(&self) -> EndpointDeclaration {
        EndpointDeclaration {
            method: self.method,
            method_name: self.method_name.clone(),
            path: self.path.clone(),
            params: self.params.clone(),
            query: self.query.clone(),
            headers: self.headers.clone(),
            body: self.body.clone().map(|schema| BodyInfo {
                kind: self.body_kind,
                schema,
            }),
            output: match &self.output {
                Output::Schema(schema) => OutputInfo::Schema(schema.clone()),
                Output::NoContent => OutputInfo::NoContent,
                Output::Raw(media_types) => OutputInfo::Raw {
                    media_types: media_types.clone(),
                },
                Output::Csv(csv) => OutputInfo::Csv {
                    columns: csv.columns.iter().map(|c| c.name.clone()).collect(),
                    filename: csv.filename.clone(),
                },
                Output::Sse(sse) => OutputInfo::Sse {
                    events: sse.events.clone(),
                    error_schema: sse.error_schema.clone(),
                },
                Output::Socket(socket) => OutputInfo::Socket {
                    client_messages: socket.client_messages.clone(),
                    server_messages: socket.server_messages.clone(),
                },
            },
            status: self.status,
            errors: self.errors.clone(),
            response_headers: self.response_headers.clone(),
            auth: match &self.auth {
                Auth::Public => AuthInfo::Public,
                Auth::Requires(requirements) => AuthInfo::Requires(
                    requirements
                        .iter()
                        .map(|requirement| RequirementInfo {
                            name: requirement.name().to_string(),
                            provides: requirement
                                .provides()
                                .iter()
                                .map(|c| CapabilityInfo::from(*c))
                                .collect(),
                            requires: requirement
                                .requires()
                                .iter()
                                .map(|c| CapabilityInfo::from(*c))
                                .collect(),
                        })
                        .collect(),
                ),
            },
            requirement_headers: self.requirement_headers.clone(),
            store_scopes: self.store_scopes.clone(),
            max_body_bytes: self.max_body_bytes,
            cors: self.cors.clone(),
            webhook: self.webhook.as_ref().map(|webhook| WebhookInfo {
                content_type: webhook.content_type.clone(),
                signature_header: webhook.signature_header.clone(),
            }),
            idempotency: self
                .idempotency
                .as_ref()
                .map(|idempotency| IdempotencyInfo {
                    retain_pending_ms: idempotency.retain_pending_ms,
                    retain_completed_ms: idempotency.retain_completed_ms,
                    max_stored_response_bytes: idempotency.max_stored_response_bytes,
                    store_scope: idempotency.store.scope(),
                }),
            rate_limits: self
                .rate_limits
                .iter()
                .map(|limit| RateLimitInfo {
                    limit: limit.limit,
                    window_seconds: limit.window_seconds,
                    counting: limit.counting,
                    key: match limit.key {
                        RateLimitKey::Default => RateLimitKeyKind::Default,
                        RateLimitKey::Ip => RateLimitKeyKind::Ip,
                        RateLimitKey::Session => RateLimitKeyKind::Session,
                        RateLimitKey::Custom(_) => RateLimitKeyKind::Custom,
                    },
                    reset_on_success: limit.reset_on_success,
                    on_missing_ip: limit.on_missing_ip,
                    store_scope: limit.store.scope(),
                })
                .collect(),
        }
    }
}

impl Router {
    /// Every registered endpoint's declaration, in dispatch
    /// (specificity) order (spec B-53).
    pub fn declarations(&self) -> Vec<EndpointDeclaration> {
        self.endpoints.iter().map(Endpoint::declaration).collect()
    }

    /// How many endpoints are registered.
    pub fn endpoint_count(&self) -> usize {
        self.endpoints.len()
    }
}
