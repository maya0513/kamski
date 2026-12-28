//! Endpoint idempotency store contract (B-20..B-22, S-04).
//!
//! Atomicity: `claim` is one atomic step — exactly one caller wins
//! a key, every duplicate observes the winner's record. `complete`
//! and `release` only take effect from the claim that won (matching
//! `claim_id`); a stale claim whose lease expired cannot overwrite
//! or release a newer claim. This deduplicates requests; it is not
//! exactly-once execution (the pending retention is a lease, B-22).

use crate::clock::{Clock, SystemClock};
use crate::contract::{Entries, Scope, check_key, check_max_entries, check_positive_ms, lock};
use crate::error::{StoreError, StoreResult};
use kamski_core::DeclarationError;
use std::sync::{Arc, Mutex};

/// A response stored for replay. `set-cookie` headers are the
/// caller's to strip before storing (B-21: never replayed).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum IdempotencyState {
    Pending,
    Completed,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IdempotencyRecord {
    /// Fingerprint of the validated input that claimed the key. A
    /// duplicate with a different fingerprint is key reuse (422),
    /// decided by the caller from this record.
    pub fingerprint: String,
    pub claim_id: String,
    pub state: IdempotencyState,
    /// Present exactly when `state` is `Completed`.
    pub response: Option<StoredResponse>,
    pub expires_at_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ClaimOutcome {
    /// This caller won the key and must run the handler, then
    /// `complete` or `release` with the same `claim_id`.
    Claimed,
    /// Another claim holds (or held) the key; the record says
    /// whether it is still pending (409) or replayable.
    Duplicate(IdempotencyRecord),
}

pub(crate) fn check_stored_response(store: &str, response: &StoredResponse) -> StoreResult<()> {
    if !(100..=599).contains(&response.status) {
        return Err(StoreError::invalid_argument(format!(
            "{store}: stored response status {} is not an HTTP status; \
             store the status the handler answered (100-599)",
            response.status
        )));
    }
    for (name, _) in &response.headers {
        if name.is_empty() || name.chars().any(|c| c.is_control() || c == ':') {
            return Err(StoreError::invalid_argument(format!(
                "{store}: stored response header name {name:?} is not a valid \
                 header name; store headers as (name, value) pairs without colons"
            )));
        }
    }
    Ok(())
}

/// The endpoint idempotency store contract. The key is composed by
/// the caller from endpoint, principal, and the client's
/// `Idempotency-Key` (B-21); the store treats it as opaque.
pub trait EndpointIdempotencyStore: Send + Sync {
    /// Atomically claim `key` for `retain_pending_ms`. An expired
    /// record (pending lease or completed retention) is claimable
    /// again.
    fn claim(
        &self,
        key: &str,
        fingerprint: &str,
        claim_id: &str,
        retain_pending_ms: u64,
    ) -> StoreResult<ClaimOutcome>;
    /// Record the completed response for replay until
    /// `retain_completed_ms` from now; `0` releases the claim
    /// immediately (concurrent guard only). Returns `false` when
    /// the claim is no longer held by `claim_id` (ignored, S-04).
    fn complete(
        &self,
        key: &str,
        claim_id: &str,
        response: StoredResponse,
        retain_completed_ms: u64,
    ) -> StoreResult<bool>;
    /// Release a pending claim without storing a response (handler
    /// failure). Returns `false` when not held by `claim_id`.
    fn release(&self, key: &str, claim_id: &str) -> StoreResult<bool>;
    /// The live record for `key`, if any. Never claims.
    fn peek(&self, key: &str) -> StoreResult<Option<IdempotencyRecord>>;
    fn scope(&self) -> Scope;
}

/// In-memory implementation (process scope). Over the entry cap,
/// expired records go first, then those closest to expiry (S-04).
pub struct MemoryIdempotencyStore {
    max_entries: Option<usize>,
    clock: Arc<dyn Clock>,
    records: Mutex<Entries<IdempotencyRecord>>,
}

impl MemoryIdempotencyStore {
    pub fn new() -> MemoryIdempotencyStore {
        MemoryIdempotencyStore::with_options(None, Arc::new(SystemClock))
            .expect("no limit is always valid")
    }

    pub fn with_options(
        max_entries: Option<usize>,
        clock: Arc<dyn Clock>,
    ) -> Result<MemoryIdempotencyStore, DeclarationError> {
        check_max_entries("memory idempotency store", max_entries)?;
        Ok(MemoryIdempotencyStore {
            max_entries,
            clock,
            records: Mutex::new(Entries::new()),
        })
    }
}

impl Default for MemoryIdempotencyStore {
    fn default() -> Self {
        Self::new()
    }
}

impl EndpointIdempotencyStore for MemoryIdempotencyStore {
    fn claim(
        &self,
        key: &str,
        fingerprint: &str,
        claim_id: &str,
        retain_pending_ms: u64,
    ) -> StoreResult<ClaimOutcome> {
        check_key("idempotency store", "key", key)?;
        check_key("idempotency store", "fingerprint", fingerprint)?;
        check_key("idempotency store", "claim_id", claim_id)?;
        check_positive_ms("idempotency store", "retain_pending_ms", retain_pending_ms)?;
        let now = self.clock.now_ms();
        let mut records = lock(&self.records);
        records.sweep_expired(now, |r| Some(r.expires_at_ms));
        if let Some(existing) = records.get(key) {
            return Ok(ClaimOutcome::Duplicate(existing.clone()));
        }
        records.upsert(
            key,
            IdempotencyRecord {
                fingerprint: fingerprint.to_string(),
                claim_id: claim_id.to_string(),
                state: IdempotencyState::Pending,
                response: None,
                expires_at_ms: now.saturating_add(retain_pending_ms),
            },
        );
        records.evict_to_cap(self.max_entries, now, |r| Some(r.expires_at_ms));
        Ok(ClaimOutcome::Claimed)
    }

    fn complete(
        &self,
        key: &str,
        claim_id: &str,
        response: StoredResponse,
        retain_completed_ms: u64,
    ) -> StoreResult<bool> {
        check_key("idempotency store", "key", key)?;
        check_key("idempotency store", "claim_id", claim_id)?;
        check_stored_response("idempotency store", &response)?;
        let now = self.clock.now_ms();
        let mut records = lock(&self.records);
        records.sweep_expired(now, |r| Some(r.expires_at_ms));
        let held = matches!(records.get(key), Some(r) if r.claim_id == claim_id);
        if !held {
            return Ok(false);
        }
        if retain_completed_ms == 0 {
            records.remove(key);
            return Ok(true);
        }
        let record = records.get_mut(key).expect("held claim exists");
        record.state = IdempotencyState::Completed;
        record.response = Some(response);
        record.expires_at_ms = now.saturating_add(retain_completed_ms);
        Ok(true)
    }

    fn release(&self, key: &str, claim_id: &str) -> StoreResult<bool> {
        check_key("idempotency store", "key", key)?;
        check_key("idempotency store", "claim_id", claim_id)?;
        let now = self.clock.now_ms();
        let mut records = lock(&self.records);
        records.sweep_expired(now, |r| Some(r.expires_at_ms));
        let held = matches!(
            records.get(key),
            Some(r) if r.claim_id == claim_id && r.state == IdempotencyState::Pending
        );
        if held {
            records.remove(key);
        }
        Ok(held)
    }

    fn peek(&self, key: &str) -> StoreResult<Option<IdempotencyRecord>> {
        check_key("idempotency store", "key", key)?;
        let now = self.clock.now_ms();
        let mut records = lock(&self.records);
        records.sweep_expired(now, |r| Some(r.expires_at_ms));
        Ok(records.get(key).cloned())
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }
}
