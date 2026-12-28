//! Transport context, request ids, client-IP normalization, dispatch
//! hooks, observability, and health declarations
//! (spec B-18/B-36/B-37/B-38).

use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use kamski_core::{DeclarationError, Method, Request, Response};

/// Per-request facts only the transport knows. A custom adapter
/// supplies the client IP through `set_client_ip` (the `setClientIp`
/// seam, spec B-18); the framework never reads forwarding headers.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DispatchContext {
    pub(crate) client_ip: Option<String>,
    pub(crate) request_id: Option<String>,
}

impl DispatchContext {
    pub fn new() -> DispatchContext {
        DispatchContext::default()
    }

    /// Record the peer IP the transport observed. The value is
    /// normalized (brackets and zone dropped, IPv4-mapped IPv6 folded
    /// to IPv4); a malformed value is an error naming the fix, never
    /// silently stored.
    pub fn set_client_ip(&mut self, ip: &str) -> Result<(), DeclarationError> {
        self.client_ip = Some(normalize_client_ip(ip)?);
        Ok(())
    }

    pub fn with_client_ip(mut self, ip: &str) -> Result<DispatchContext, DeclarationError> {
        self.set_client_ip(ip)?;
        Ok(self)
    }

    /// Supply the request id instead of taking a valid incoming
    /// `x-request-id` header or generating one.
    pub fn set_request_id(&mut self, request_id: &str) -> Result<(), DeclarationError> {
        if !valid_request_id(request_id) {
            return Err(DeclarationError(format!(
                "request id {request_id:?} is not 1-128 visible ASCII characters \
                 without spaces; supply a printable token or let the framework \
                 generate one"
            )));
        }
        self.request_id = Some(request_id.to_string());
        Ok(())
    }

    pub fn client_ip(&self) -> Option<&str> {
        self.client_ip.as_deref()
    }
}

/// Normalize a transport-supplied client IP (spec B-18): brackets and
/// a zone id are dropped, an IPv4-mapped IPv6 address folds to IPv4,
/// and anything that is not an IP literal is rejected.
pub fn normalize_client_ip(raw: &str) -> Result<String, DeclarationError> {
    let fail = || {
        DeclarationError(format!(
            "client IP {raw:?} is not an IPv4 or IPv6 literal; the transport must \
             supply the peer address it observed, not a forwarding header value"
        ))
    };
    let mut text = raw.trim();
    if let Some(inner) = text.strip_prefix('[').and_then(|t| t.strip_suffix(']')) {
        text = inner;
    }
    if let Some((addr, _zone)) = text.split_once('%') {
        text = addr;
    }
    let ip: IpAddr = text.parse().map_err(|_| fail())?;
    Ok(match ip {
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => IpAddr::V4(v4).to_string(),
            None => IpAddr::V6(v6).to_string(),
        },
        IpAddr::V4(v4) => v4.to_string(),
    })
}

/// The rate-limit bucket key for a normalized client IP: IPv6
/// addresses aggregate by their /64 prefix (spec B-18).
pub fn client_ip_bucket(normalized: &str) -> String {
    match normalized.parse::<IpAddr>() {
        Ok(IpAddr::V6(v6)) => {
            let segments = v6.segments();
            let masked = std::net::Ipv6Addr::new(
                segments[0],
                segments[1],
                segments[2],
                segments[3],
                0,
                0,
                0,
                0,
            );
            format!("{masked}/64")
        }
        _ => normalized.to_string(),
    }
}

pub(crate) fn valid_request_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128 && value.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

static REQUEST_COUNTER: AtomicU64 = AtomicU64::new(0);

pub(crate) fn generate_request_id() -> String {
    let count = REQUEST_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("req-{nanos:x}-{count:x}")
}

/// A frozen, masked view of the request handed to hooks (spec B-36):
/// sensitive header values and sensitive query values are replaced,
/// and the snapshot is a copy the hook cannot use to reach the
/// request itself.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RequestSnapshot {
    pub method: Method,
    pub path: String,
    pub query: String,
    pub headers: Vec<(String, String)>,
    pub client_ip: Option<String>,
    pub request_id: String,
}

const SENSITIVE_HEADERS: [&str; 8] = [
    "authorization",
    "cookie",
    "proxy-authorization",
    "set-cookie",
    "x-api-key",
    "x-auth-token",
    "x-csrf-token",
    "x-session-token",
];

const SENSITIVE_QUERY_KEYS: [&str; 7] = [
    "access_token",
    "api_key",
    "password",
    "secret",
    "session",
    "signature",
    "token",
];

pub(crate) fn snapshot(req: &Request, ctx: &DispatchContext, request_id: &str) -> RequestSnapshot {
    let headers = req
        .headers
        .iter()
        .map(|(name, value)| {
            let masked = SENSITIVE_HEADERS.contains(&name.to_ascii_lowercase().as_str());
            (
                name.clone(),
                if masked {
                    "***".to_string()
                } else {
                    value.clone()
                },
            )
        })
        .collect();
    let query = req
        .query
        .split('&')
        .map(|pair| match pair.split_once('=') {
            Some((key, _)) if SENSITIVE_QUERY_KEYS.contains(&key.to_ascii_lowercase().as_str()) => {
                format!("{key}=***")
            }
            _ => pair.to_string(),
        })
        .collect::<Vec<_>>()
        .join("&");
    RequestSnapshot {
        method: req.method,
        path: req.path.clone(),
        query,
        headers,
        client_ip: ctx.client_ip.clone(),
        request_id: request_id.to_string(),
    }
}

/// A failure the framework reports through `onError` (spec B-36):
/// handler and requirement panics, response validation failures,
/// webhook verification exceptions, and dropped SSE events. The
/// response itself never carries these details.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ErrorEvent {
    pub kind: &'static str,
    pub message: String,
    pub method: Method,
    pub path: String,
    pub request_id: String,
}

pub(crate) type OnRequest = Arc<dyn Fn(&RequestSnapshot) + Send + Sync>;
pub(crate) type OnResponse = Arc<dyn Fn(&RequestSnapshot, &Response) + Send + Sync>;
pub(crate) type OnError = Arc<dyn Fn(&ErrorEvent) + Send + Sync>;

#[derive(Default, Clone)]
pub(crate) struct Hooks {
    pub on_request: Option<OnRequest>,
    pub on_response: Option<OnResponse>,
    pub on_error: Option<OnError>,
}

/// Observability sink (spec B-37). Every method defaults to doing
/// nothing; sink failures are isolated by the dispatcher.
pub trait ObservabilitySink: Send + Sync {
    fn log(&self, _level: &str, _message: &str, _request_id: &str) {}
    fn count(&self, _name: &str, _request_id: &str) {}
    fn observe(&self, _name: &str, _duration_ms: f64, _request_id: &str) {}
    fn trace(&self, _name: &str, _request_id: &str) {}
}

#[derive(Clone, Debug, PartialEq)]
pub enum SinkEvent {
    Log {
        level: String,
        message: String,
        request_id: String,
    },
    Count {
        name: String,
        request_id: String,
    },
    Observe {
        name: String,
        duration_ms: f64,
        request_id: String,
    },
    Trace {
        name: String,
        request_id: String,
    },
}

/// In-memory sink for tests and single-process use (spec B-37).
#[derive(Default)]
pub struct MemorySink {
    events: Mutex<Vec<SinkEvent>>,
}

impl MemorySink {
    pub fn new() -> MemorySink {
        MemorySink::default()
    }

    pub fn events(&self) -> Vec<SinkEvent> {
        self.events.lock().map(|e| e.clone()).unwrap_or_default()
    }

    fn push(&self, event: SinkEvent) {
        if let Ok(mut events) = self.events.lock() {
            events.push(event);
        }
    }
}

impl ObservabilitySink for MemorySink {
    fn log(&self, level: &str, message: &str, request_id: &str) {
        self.push(SinkEvent::Log {
            level: level.to_string(),
            message: message.to_string(),
            request_id: request_id.to_string(),
        });
    }

    fn count(&self, name: &str, request_id: &str) {
        self.push(SinkEvent::Count {
            name: name.to_string(),
            request_id: request_id.to_string(),
        });
    }

    fn observe(&self, name: &str, duration_ms: f64, request_id: &str) {
        self.push(SinkEvent::Observe {
            name: name.to_string(),
            duration_ms,
            request_id: request_id.to_string(),
        });
    }

    fn trace(&self, name: &str, request_id: &str) {
        self.push(SinkEvent::Trace {
            name: name.to_string(),
            request_id: request_id.to_string(),
        });
    }
}

/// Health declaration (spec B-38): liveness answers without running
/// checks, readiness runs them. Paths must not collide with an
/// endpoint path; health answers before endpoints.
pub struct Health {
    pub liveness_path: String,
    pub readiness_path: String,
    pub(crate) checks: Vec<(String, Arc<dyn Fn() -> bool + Send + Sync>)>,
}

impl Health {
    pub fn new(liveness_path: &str, readiness_path: &str) -> Health {
        Health {
            liveness_path: liveness_path.to_string(),
            readiness_path: readiness_path.to_string(),
            checks: Vec::new(),
        }
    }

    pub fn check<F>(mut self, name: &str, check: F) -> Health
    where
        F: Fn() -> bool + Send + Sync + 'static,
    {
        self.checks.push((name.to_string(), Arc::new(check)));
        self
    }
}
