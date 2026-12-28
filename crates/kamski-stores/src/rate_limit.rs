//! Rate limit store contract (B-17..B-19, S-03).
//!
//! The window is a **sliding window log**: an event counts while it
//! is younger than the window, so capacity returns continuously as
//! events age out, never in a fixed-window cliff. (The extracted
//! spec could not determine the window kind, Q-09; sliding is the
//! adopted ruling, recorded in the spec revision.) The transition
//! is a pure function over the event list, and the store's
//! `consume` applies it atomically: check-and-record is one step,
//! so concurrent requests cannot both take the last slot.

use crate::clock::{Clock, SystemClock};
use crate::contract::{Entries, Scope, check_key, check_max_entries, check_positive_ms, lock};
use crate::error::{StoreError, StoreResult};
use kamski_core::DeclarationError;
use std::sync::{Arc, Mutex};

/// A pure sliding-window transition over a bucket's event list:
/// `(events, now_ms, limit, window_ms) -> (next events, decision)`.
pub type RateTransition = fn(&[u64], u64, u64, u64) -> (Vec<u64>, RateDecision);

/// Outcome of evaluating a bucket against a limit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RateDecision {
    /// Whether the request may proceed (for `consume`: whether it
    /// was recorded).
    pub allowed: bool,
    /// Events currently inside the window, including this one when
    /// `consume`/`record` recorded it.
    pub count: u64,
    /// Slots left in the window after this decision.
    pub remaining: u64,
    /// When denied, milliseconds until the oldest in-window event
    /// ages out and a slot frees. `0` when allowed.
    pub retry_after_ms: u64,
    /// When the oldest in-window event expires; `None` when the
    /// bucket is empty.
    pub earliest_expiry_ms: Option<u64>,
}

fn check_limit(store: &str, limit: u64, window_ms: u64) -> StoreResult<()> {
    if limit == 0 {
        return Err(StoreError::invalid_argument(format!(
            "{store}: limit must be a positive integer, got 0; \
             declare at least 1, or remove the rate limit declaration"
        )));
    }
    check_positive_ms(store, "window_ms", window_ms)
}

/// Events inside the sliding window at `now_ms`, oldest first. An
/// event exactly `window_ms` old has aged out.
fn in_window(events: &[u64], now_ms: u64, window_ms: u64) -> Vec<u64> {
    let mut live: Vec<u64> = events
        .iter()
        .copied()
        .filter(|&t| now_ms.saturating_sub(t) < window_ms)
        .collect();
    live.sort_unstable();
    live
}

fn decide(live: &[u64], limit: u64, window_ms: u64, now_ms: u64) -> RateDecision {
    let count = live.len() as u64;
    let allowed = count < limit;
    RateDecision {
        allowed,
        count,
        remaining: limit.saturating_sub(count),
        retry_after_ms: if allowed {
            0
        } else {
            live.first()
                .map(|oldest| oldest.saturating_add(window_ms).saturating_sub(now_ms))
                .unwrap_or(0)
        },
        earliest_expiry_ms: live.first().map(|oldest| oldest + window_ms),
    }
}

/// Pure transition: evaluate `events` without recording. Returns
/// the pruned event list (aged-out events dropped) and the decision
/// a new request would get.
pub fn rate_peek(
    events: &[u64],
    now_ms: u64,
    limit: u64,
    window_ms: u64,
) -> (Vec<u64>, RateDecision) {
    let live = in_window(events, now_ms, window_ms);
    let decision = decide(&live, limit, window_ms, now_ms);
    (live, decision)
}

/// Pure transition: record an event at `now_ms` if the limit
/// allows. A denied consume records nothing. The returned decision
/// counts the new event when allowed.
pub fn rate_consume(
    events: &[u64],
    now_ms: u64,
    limit: u64,
    window_ms: u64,
) -> (Vec<u64>, RateDecision) {
    let (mut live, before) = rate_peek(events, now_ms, limit, window_ms);
    if !before.allowed {
        return (live, before);
    }
    live.push(now_ms);
    let mut decision = decide(&live, limit, window_ms, now_ms);
    // The request was allowed even when it filled the last slot.
    decision.allowed = true;
    decision.retry_after_ms = 0;
    (live, decision)
}

/// Pure transition: record an event unconditionally (failure
/// counting, B-17: the failure already happened, so it is recorded
/// even at or over the limit).
pub fn rate_record(
    events: &[u64],
    now_ms: u64,
    limit: u64,
    window_ms: u64,
) -> (Vec<u64>, RateDecision) {
    let (mut live, _) = rate_peek(events, now_ms, limit, window_ms);
    live.push(now_ms);
    let decision = decide(&live, limit, window_ms, now_ms);
    (live, decision)
}

/// The rate limit store contract. `consume` is atomic
/// (check-and-record in one step); `peek` never records; `record`
/// always records; `reset` clears the bucket (reset-on-success).
/// Keys are opaque bucket names composed by the caller (endpoint,
/// limit identity, and key value); a session-derived key must be a
/// hash, never the session id itself (B-19).
pub trait RateLimitStore: Send + Sync {
    fn consume(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision>;
    fn peek(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision>;
    fn record(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision>;
    fn reset(&self, key: &str) -> StoreResult<()>;
    fn scope(&self) -> Scope;
}

/// In-memory `RateLimitStore` (process scope). Buckets whose events
/// have all aged out are swept on write; over the entry cap the
/// bucket closest to expiry is evicted first.
pub struct MemoryRateLimitStore {
    max_entries: Option<usize>,
    clock: Arc<dyn Clock>,
    buckets: Mutex<Entries<Vec<u64>>>,
}

impl MemoryRateLimitStore {
    pub fn new() -> MemoryRateLimitStore {
        MemoryRateLimitStore::with_options(None, Arc::new(SystemClock))
            .expect("no limit is always valid")
    }

    pub fn with_options(
        max_entries: Option<usize>,
        clock: Arc<dyn Clock>,
    ) -> Result<MemoryRateLimitStore, DeclarationError> {
        check_max_entries("memory rate limit store", max_entries)?;
        Ok(MemoryRateLimitStore {
            max_entries,
            clock,
            buckets: Mutex::new(Entries::new()),
        })
    }

    fn apply(
        &self,
        key: &str,
        limit: u64,
        window_ms: u64,
        transition: RateTransition,
        write: bool,
    ) -> StoreResult<RateDecision> {
        check_key("rate limit store", "key", key)?;
        check_limit("rate limit store", limit, window_ms)?;
        let now = self.clock.now_ms();
        let mut buckets = lock(&self.buckets);
        let events = buckets.get(key).cloned().unwrap_or_default();
        let (next, decision) = transition(&events, now, limit, window_ms);
        if write {
            if next.is_empty() {
                buckets.remove(key);
            } else {
                buckets.upsert(key, next);
            }
            // A bucket expires when its newest event ages out; the
            // cap evicts closest-to-expiry first. The window differs
            // per limit, so expiry here is the newest event time.
            buckets.evict_to_cap(self.max_entries, 0, |events| events.iter().max().copied());
        }
        Ok(decision)
    }
}

impl Default for MemoryRateLimitStore {
    fn default() -> Self {
        Self::new()
    }
}

impl RateLimitStore for MemoryRateLimitStore {
    fn consume(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision> {
        self.apply(key, limit, window_ms, rate_consume, true)
    }

    fn peek(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision> {
        self.apply(key, limit, window_ms, rate_peek, false)
    }

    fn record(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision> {
        self.apply(key, limit, window_ms, rate_record, true)
    }

    fn reset(&self, key: &str) -> StoreResult<()> {
        check_key("rate limit store", "key", key)?;
        lock(&self.buckets).remove(key);
        Ok(())
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }
}
