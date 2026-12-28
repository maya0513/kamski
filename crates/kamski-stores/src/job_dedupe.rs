//! Job dedupe store contract (B-42, B-44, S-05): enqueue-side
//! deduplication for idempotent jobs and schedule occurrences.
//! Exactly one claim wins a key; duplicates observe the winner's
//! record (including its payload fingerprint, so the queue can
//! apply its reject/duplicate mismatch policy). This is not
//! exactly-once execution — the handler still needs its own care.

use crate::clock::{Clock, SystemClock};
use crate::contract::{Entries, Scope, check_key, check_max_entries, check_positive_ms, lock};
use crate::error::StoreResult;
use kamski_core::DeclarationError;
use std::sync::{Arc, Mutex};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum JobDedupeState {
    /// Claimed and not yet completed (pending/running/retrying).
    Pending,
    Completed,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct JobDedupeRecord {
    /// Fingerprint of the payload that claimed the key, when the
    /// caller supplies one.
    pub fingerprint: Option<String>,
    pub claim_id: String,
    pub state: JobDedupeState,
    pub expires_at_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum JobClaimOutcome {
    Claimed,
    Duplicate(JobDedupeRecord),
}

/// The job dedupe store contract. The key is composed by the caller
/// from job/queue scope and the idempotency key or schedule
/// occurrence identity (B-42/B-44); the store treats it as opaque.
/// `claim` is atomic; `complete`/`release` only take effect from
/// the winning `claim_id`.
pub trait JobDedupeStore: Send + Sync {
    fn claim(
        &self,
        key: &str,
        fingerprint: Option<&str>,
        claim_id: &str,
        retain_pending_ms: u64,
    ) -> StoreResult<JobClaimOutcome>;
    fn peek(&self, key: &str) -> StoreResult<Option<JobDedupeRecord>>;
    /// Mark completed, retaining the record for
    /// `retain_completed_ms`; `0` releases immediately. Returns
    /// `false` when the claim is no longer held by `claim_id`.
    fn complete(&self, key: &str, claim_id: &str, retain_completed_ms: u64) -> StoreResult<bool>;
    /// Release without completing (dead letter, B-42: released at
    /// once so the job can be enqueued again). Returns `false` when
    /// not held by `claim_id`.
    fn release(&self, key: &str, claim_id: &str) -> StoreResult<bool>;
    fn scope(&self) -> Scope;
}

/// In-memory implementation (process scope). Over the entry cap,
/// expired records go first, then those closest to expiry (S-05).
pub struct MemoryJobDedupeStore {
    max_entries: Option<usize>,
    clock: Arc<dyn Clock>,
    records: Mutex<Entries<JobDedupeRecord>>,
}

impl MemoryJobDedupeStore {
    pub fn new() -> MemoryJobDedupeStore {
        MemoryJobDedupeStore::with_options(None, Arc::new(SystemClock))
            .expect("no limit is always valid")
    }

    pub fn with_options(
        max_entries: Option<usize>,
        clock: Arc<dyn Clock>,
    ) -> Result<MemoryJobDedupeStore, DeclarationError> {
        check_max_entries("memory job dedupe store", max_entries)?;
        Ok(MemoryJobDedupeStore {
            max_entries,
            clock,
            records: Mutex::new(Entries::new()),
        })
    }
}

impl Default for MemoryJobDedupeStore {
    fn default() -> Self {
        Self::new()
    }
}

impl JobDedupeStore for MemoryJobDedupeStore {
    fn claim(
        &self,
        key: &str,
        fingerprint: Option<&str>,
        claim_id: &str,
        retain_pending_ms: u64,
    ) -> StoreResult<JobClaimOutcome> {
        check_key("job dedupe store", "key", key)?;
        if let Some(fingerprint) = fingerprint {
            check_key("job dedupe store", "fingerprint", fingerprint)?;
        }
        check_key("job dedupe store", "claim_id", claim_id)?;
        check_positive_ms("job dedupe store", "retain_pending_ms", retain_pending_ms)?;
        let now = self.clock.now_ms();
        let mut records = lock(&self.records);
        records.sweep_expired(now, |r| Some(r.expires_at_ms));
        if let Some(existing) = records.get(key) {
            return Ok(JobClaimOutcome::Duplicate(existing.clone()));
        }
        records.upsert(
            key,
            JobDedupeRecord {
                fingerprint: fingerprint.map(str::to_string),
                claim_id: claim_id.to_string(),
                state: JobDedupeState::Pending,
                expires_at_ms: now.saturating_add(retain_pending_ms),
            },
        );
        records.evict_to_cap(self.max_entries, now, |r| Some(r.expires_at_ms));
        Ok(JobClaimOutcome::Claimed)
    }

    fn peek(&self, key: &str) -> StoreResult<Option<JobDedupeRecord>> {
        check_key("job dedupe store", "key", key)?;
        let now = self.clock.now_ms();
        let mut records = lock(&self.records);
        records.sweep_expired(now, |r| Some(r.expires_at_ms));
        Ok(records.get(key).cloned())
    }

    fn complete(&self, key: &str, claim_id: &str, retain_completed_ms: u64) -> StoreResult<bool> {
        check_key("job dedupe store", "key", key)?;
        check_key("job dedupe store", "claim_id", claim_id)?;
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
        record.state = JobDedupeState::Completed;
        record.expires_at_ms = now.saturating_add(retain_completed_ms);
        Ok(true)
    }

    fn release(&self, key: &str, claim_id: &str) -> StoreResult<bool> {
        check_key("job dedupe store", "key", key)?;
        check_key("job dedupe store", "claim_id", claim_id)?;
        let now = self.clock.now_ms();
        let mut records = lock(&self.records);
        records.sweep_expired(now, |r| Some(r.expires_at_ms));
        let held = matches!(records.get(key), Some(r) if r.claim_id == claim_id);
        if held {
            records.remove(key);
        }
        Ok(held)
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }
}
