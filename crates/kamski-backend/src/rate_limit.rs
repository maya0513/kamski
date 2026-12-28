//! Endpoint rate limits (spec B-17..B-19): declaration, the gate at
//! dispatch position 11, and the failure/reset accounting after the
//! response is decided.
//!
//! Every declared limit is checked on every request that reaches the
//! gate. A limit counting `requests` consumes its slot even when
//! another limit denies the request; a limit counting `failures`
//! only peeks at the gate and records after the handler answers a
//! declared error. Denial answers `429` with `retry-after` set to
//! the longest wait among the denying limits. The window is the
//! store's sliding window log. An endpoint with no declaration is
//! not limited.

use std::sync::Arc;

use kamski_core::{DeclarationError, Resolved};
use kamski_stores::RateLimitStore;

use crate::declare::fail;
use crate::types::{Auth, Input, Output};

/// What a rate limit counts (spec B-17).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RateCounting {
    /// Every request that reaches the gate.
    Requests,
    /// Only requests the handler answers with a declared error.
    /// Gate denial, validation and requirement failure, and handler
    /// failure never count.
    Failures,
}

impl RateCounting {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            RateCounting::Requests => "requests",
            RateCounting::Failures => "failures",
        }
    }
}

/// What a `key: ip` limit does when the transport supplied no client
/// IP (spec B-18). There is no option to skip the limit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OnMissingIp {
    /// Refuse the request with `429`.
    Reject,
    /// Count it in one bucket shared by every unknown-IP request.
    Shared,
}

impl OnMissingIp {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            OnMissingIp::Reject => "reject",
            OnMissingIp::Shared => "shared",
        }
    }
}

/// What a custom rate-limit key function sees: the validated input,
/// the resolved requirement values, and the normalized client IP
/// (`None` when the transport supplied none, spec B-18).
pub struct RateLimitKeyInfo<'a> {
    pub input: &'a Input,
    pub resolved: &'a Resolved,
    pub client_ip: Option<&'a str>,
}

pub(crate) type RateKeyFn = Arc<dyn Fn(&RateLimitKeyInfo<'_>) -> Option<String> + Send + Sync>;

/// How a rate limit partitions its buckets (spec B-18).
#[derive(Clone)]
pub enum RateLimitKey {
    /// One bucket for the whole endpoint limit.
    Default,
    /// Per client IP; IPv6 addresses aggregate by their /64 prefix.
    /// Requires an `on_missing_ip` declaration.
    Ip,
    /// Per session; the session id is hashed, never stored. Requires
    /// a session requirement on the endpoint.
    Session,
    /// Per value the function returns, for example a normalized
    /// email from the input. Returning `None`, an empty value, or a
    /// value with control characters breaks the key contract and
    /// answers `500` without running the handler.
    Custom(RateKeyFn),
}

impl RateLimitKey {
    pub fn custom<F>(key: F) -> RateLimitKey
    where
        F: Fn(&RateLimitKeyInfo<'_>) -> Option<String> + Send + Sync + 'static,
    {
        RateLimitKey::Custom(Arc::new(key))
    }

    pub(crate) fn kind_name(&self) -> &'static str {
        match self {
            RateLimitKey::Default => "default",
            RateLimitKey::Ip => "ip",
            RateLimitKey::Session => "session",
            RateLimitKey::Custom(_) => "custom",
        }
    }
}

impl std::fmt::Debug for RateLimitKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.kind_name())
    }
}

/// One declared rate limit. Declare several on one endpoint with
/// `rate_limits`; each is an independent bucket, including two
/// limits declaring the same key (spec B-17). Cloning a declaration
/// to several endpoints keeps independent buckets: the bucket key
/// includes the endpoint, so each endpoint gets its own budget.
#[derive(Clone)]
pub struct RateLimit {
    pub limit: u64,
    pub window_seconds: u64,
    pub store: Arc<dyn RateLimitStore>,
    pub key: RateLimitKey,
    pub counting: RateCounting,
    pub reset_on_success: bool,
    pub on_missing_ip: Option<OnMissingIp>,
}

impl RateLimit {
    /// A limit counting requests in one endpoint-wide bucket.
    pub fn new(limit: u64, window_seconds: u64, store: Arc<dyn RateLimitStore>) -> RateLimit {
        RateLimit {
            limit,
            window_seconds,
            store,
            key: RateLimitKey::Default,
            counting: RateCounting::Requests,
            reset_on_success: false,
            on_missing_ip: None,
        }
    }

    pub fn key(mut self, key: RateLimitKey) -> RateLimit {
        self.key = key;
        self
    }

    pub fn counting(mut self, counting: RateCounting) -> RateLimit {
        self.counting = counting;
        self
    }

    /// Clear this limit's bucket when the handler succeeds. Only
    /// limits declaring it are cleared (spec B-17).
    pub fn reset_on_success(mut self, reset: bool) -> RateLimit {
        self.reset_on_success = reset;
        self
    }

    pub fn on_missing_ip(mut self, on_missing_ip: OnMissingIp) -> RateLimit {
        self.on_missing_ip = Some(on_missing_ip);
        self
    }

    pub(crate) fn window_ms(&self) -> u64 {
        self.window_seconds.saturating_mul(1000)
    }
}

pub(crate) fn check_rate_limits(
    label: &str,
    limits: &[RateLimit],
    output: &Output,
    auth: &Auth,
    success_status: u16,
    error_statuses: &[u16],
) -> Result<(), DeclarationError> {
    if limits.is_empty() {
        return Ok(());
    }
    if matches!(output, Output::Sse(_)) {
        return Err(fail(
            label,
            "a rate limit cannot stand beside an SSE output: the gate would \
             count stream openings, not the events the limit means to bound; \
             remove the rate limit or the SSE output"
                .into(),
        ));
    }
    if success_status == 429 || error_statuses.contains(&429) {
        return Err(fail(
            label,
            "status 429 is declared beside a rate limit, but the framework \
             answers 429 itself when the gate denies; remove the 429 \
             declaration so a gate denial cannot be confused with a handler \
             response"
                .into(),
        ));
    }
    let session_providers = match auth {
        Auth::Public => 0,
        Auth::Requires(requirements) => requirements
            .iter()
            .filter(|r| r.provides().iter().any(|c| c.name == "session"))
            .count(),
    };
    for (index, limit) in limits.iter().enumerate() {
        let nth = index + 1;
        if limit.limit == 0 {
            return Err(fail(
                label,
                format!(
                    "rate limit {nth} declares limit 0, which would deny every \
                     request; declare at least 1, or remove the rate limit"
                ),
            ));
        }
        if limit.window_seconds == 0 || limit.window_seconds > u64::MAX / 1000 {
            return Err(fail(
                label,
                format!(
                    "rate limit {nth} declares windowSeconds {}, which is not a \
                     positive window; declare the window in whole seconds, such \
                     as 900",
                    limit.window_seconds
                ),
            ));
        }
        match (&limit.key, limit.on_missing_ip) {
            (RateLimitKey::Ip, None) => {
                return Err(fail(
                    label,
                    format!(
                        "rate limit {nth} keys by ip without onMissingIp; declare \
                         onMissingIp reject to refuse requests whose client IP is \
                         unknown, or shared to count them in one shared bucket — \
                         there is no option to skip the limit"
                    ),
                ));
            }
            (RateLimitKey::Ip, Some(_)) => {}
            (_, Some(_)) => {
                return Err(fail(
                    label,
                    format!(
                        "rate limit {nth} declares onMissingIp but does not key by \
                         ip, so the declaration would be inert; key the limit by \
                         ip or remove onMissingIp"
                    ),
                ));
            }
            (_, None) => {}
        }
        if matches!(limit.key, RateLimitKey::Session) && session_providers != 1 {
            return Err(fail(
                label,
                format!(
                    "rate limit {nth} keys by session but the endpoint declares \
                     {session_providers} session requirements; declare exactly one \
                     session requirement for the limit to key by, or choose \
                     another key"
                ),
            ));
        }
    }
    Ok(())
}
