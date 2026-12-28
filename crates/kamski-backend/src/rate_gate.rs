//! The rate-limit gate at dispatch position 11 and the accounting
//! after the response (spec B-17..B-19). Declaration types and
//! checks live in `rate_limit`.

use std::panic::{AssertUnwindSafe, catch_unwind};

use kamski_core::{Capability, Request, Resolved, Response};

use crate::dispatch::{Call, HandlerOutcome};
use crate::hash::hash_parts;
use crate::hooks::client_ip_bucket;
use crate::rate_limit::{OnMissingIp, RateCounting, RateLimit, RateLimitKey, RateLimitKeyInfo};
use crate::types::Input;
use crate::{Endpoint, Router};

/// The buckets one request resolved, kept for the accounting after
/// the response. One entry per declared limit, in declaration order.
pub(crate) struct RateGate {
    buckets: Vec<String>,
}

impl Endpoint {
    /// The rate-limit gate (dispatch position 11, after the
    /// idempotency replay check): resolve every bucket key, then
    /// check every limit. `Err` is the response to answer.
    pub(crate) fn rate_gate(
        &self,
        router: &Router,
        req: &Request,
        call: &Call<'_>,
        input: &Input,
        resolved: &Resolved,
    ) -> Result<RateGate, Response> {
        // Resolve all keys before consuming anything, so a key that
        // breaks its contract cannot leave earlier limits consumed.
        let mut buckets: Vec<Option<String>> = Vec::with_capacity(self.rate_limits.len());
        for (index, limit) in self.rate_limits.iter().enumerate() {
            match self.bucket_key(index, limit, call, input, resolved) {
                Ok(bucket) => buckets.push(bucket),
                Err(cause) => {
                    router.report_error(req, call, "rate_limit_key_failed", cause);
                    return Err(Response::error(500, "internal_error"));
                }
            }
        }

        let mut denial_retry_ms: Option<u64> = None;
        let mut store_failed = false;
        for (limit, bucket) in self.rate_limits.iter().zip(&buckets) {
            let Some(bucket) = bucket else {
                // onMissingIp: reject, with no bucket to consume.
                let wait = limit.window_ms();
                denial_retry_ms = Some(denial_retry_ms.map_or(wait, |w: u64| w.max(wait)));
                continue;
            };
            let decision = match limit.counting {
                RateCounting::Requests => {
                    limit.store.consume(bucket, limit.limit, limit.window_ms())
                }
                RateCounting::Failures => limit.store.peek(bucket, limit.limit, limit.window_ms()),
            };
            match decision {
                Ok(decision) if decision.allowed => {}
                Ok(decision) => {
                    let wait = decision.retry_after_ms.max(1);
                    denial_retry_ms = Some(denial_retry_ms.map_or(wait, |w: u64| w.max(wait)));
                }
                Err(error) => {
                    store_failed = true;
                    router.report_error(
                        req,
                        call,
                        "rate_limit_store_failed",
                        format!(
                            "rate limit store for {} {} failed at the gate: {error}",
                            self.method_name, self.path
                        ),
                    );
                }
            }
        }
        if store_failed {
            // A store failure is never disguised as an allowance or a
            // denial: fail closed (spec B-19).
            return Err(Response::error(500, "internal_error"));
        }
        if let Some(retry_ms) = denial_retry_ms {
            let mut response = Response::error(429, "rate_limited");
            response.headers.push((
                "retry-after".to_string(),
                retry_ms.div_ceil(1000).max(1).to_string(),
            ));
            return Err(response);
        }
        Ok(RateGate {
            buckets: buckets.into_iter().map(Option::unwrap_or_default).collect(),
        })
    }

    fn bucket_key(
        &self,
        index: usize,
        limit: &RateLimit,
        call: &Call<'_>,
        input: &Input,
        resolved: &Resolved,
    ) -> Result<Option<String>, String> {
        let value: String = match &limit.key {
            RateLimitKey::Default => "endpoint".to_string(),
            RateLimitKey::Ip => match call.ctx.client_ip() {
                Some(ip) => client_ip_bucket(ip),
                None => match limit.on_missing_ip {
                    Some(OnMissingIp::Shared) => "shared-unknown-ip".to_string(),
                    // Reject is checked at declaration; None cannot
                    // reach here for an ip key.
                    _ => return Ok(None),
                },
            },
            RateLimitKey::Session => {
                let id = resolved
                    .get_capability(Capability::any("session"))
                    .and_then(|value| value.get("id"))
                    .and_then(|id| id.as_str())
                    .filter(|id| !id.is_empty());
                match id {
                    Some(id) => id.to_string(),
                    None => {
                        return Err(format!(
                            "rate limit {} on {} {} keys by session, but the resolved \
                             session value carries no id; the session requirement \
                             must resolve a value with an id field",
                            index + 1,
                            self.method_name,
                            self.path
                        ));
                    }
                }
            }
            RateLimitKey::Custom(key_fn) => {
                let info = RateLimitKeyInfo {
                    input,
                    resolved,
                    client_ip: call.ctx.client_ip(),
                };
                let outcome = catch_unwind(AssertUnwindSafe(|| key_fn(&info)));
                match outcome {
                    Ok(Some(value))
                        if !value.is_empty() && !value.chars().any(char::is_control) =>
                    {
                        value
                    }
                    Ok(_) => {
                        return Err(format!(
                            "rate limit {} on {} {} has a custom key function that \
                             returned no usable key; return a non-empty key without \
                             control characters for every request",
                            index + 1,
                            self.method_name,
                            self.path
                        ));
                    }
                    Err(_) => {
                        return Err(format!(
                            "rate limit {} on {} {} has a custom key function that \
                             panicked",
                            index + 1,
                            self.method_name,
                            self.path
                        ));
                    }
                }
            }
        };
        Ok(Some(hash_parts(&[
            "rate-limit",
            &self.method_name,
            &self.path,
            &index.to_string(),
            limit.key.kind_name(),
            &value,
        ])))
    }

    /// Accounting after the response is decided (spec B-17): a
    /// declared error records into every failures limit, a success
    /// clears the limits that declare reset-on-success. A store
    /// failure here is reported through onError and the response is
    /// still returned, as with idempotency completion (B-22).
    pub(crate) fn rate_finish(
        &self,
        router: &Router,
        req: &Request,
        call: &Call<'_>,
        gate: &RateGate,
        outcome: HandlerOutcome,
    ) {
        for (limit, bucket) in self.rate_limits.iter().zip(&gate.buckets) {
            if bucket.is_empty() {
                continue;
            }
            let result = match outcome {
                HandlerOutcome::DeclaredError if limit.counting == RateCounting::Failures => {
                    Some(limit.store.record(bucket, limit.limit, limit.window_ms()))
                }
                HandlerOutcome::Success if limit.reset_on_success => limit
                    .store
                    .reset(bucket)
                    .map(|()| kamski_stores::RateDecision {
                        allowed: true,
                        count: 0,
                        remaining: limit.limit,
                        retry_after_ms: 0,
                        earliest_expiry_ms: None,
                    })
                    .into(),
                _ => None,
            };
            if let Some(Err(error)) = result {
                router.report_error(
                    req,
                    call,
                    "rate_limit_store_failed",
                    format!(
                        "rate limit store for {} {} failed recording the outcome: {error}",
                        self.method_name, self.path
                    ),
                );
            }
        }
    }
}
