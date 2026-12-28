//! External job dedupe store connection (spec B-42/B-44): a
//! `JobDedupeStore` plugged into the queue makes idempotent-job
//! dedupe, schedule-occurrence dedupe, and overlap skipping hold
//! across processes, as wide as the store's declared scope.
//! Without one, the same guarantees hold inside this process only
//! (the queue's own entries), which is process scope and is
//! reported as such by `MemoryQueue::dedupe_scope`.
//!
//! Claims are leases: `retain_pending_ms` bounds how long a claim
//! blocks duplicates, so a handler running past it lets a duplicate
//! enqueue. Completion records the completed retention, a dead
//! letter releases at once. This is enqueue-side deduplication,
//! never exactly-once execution (spec X-02): the handler must
//! still tolerate a repeat.
//!
//! There is deliberately no ctx injection of the queue (spec
//! B-54): the core has no ctx, so application code holds the queue
//! or producer value it declared and passes it where it is needed,
//! the same way it holds a store. When a ctx lands, injecting the
//! producer is a transport decision, not a queue change.

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use kamski_core::DeclarationError;
use kamski_stores::{JobClaimOutcome, JobDedupeStore, Scope};
use kamski_validation::Value;

use crate::hash::hash_parts;
use crate::jobs::{JobError, Jobs};
use crate::queue::MemoryQueue;

/// One claim this queue holds in the external dedupe store, to be
/// settled when the entry completes or dead-letters.
#[derive(Clone, Debug)]
pub(crate) struct DedupeClaim {
    pub(crate) key: String,
    pub(crate) claim_id: String,
    /// Completed retention to record on success; `0` releases.
    pub(crate) retain_completed_ms: u64,
}

/// The store key for an idempotent job enqueue. Hashed from
/// length-prefixed parts, so the client-supplied key is never
/// stored verbatim and part boundaries cannot be forged.
pub(crate) fn job_key(queue_scope: bool, job_name: &str, key: &str) -> String {
    if queue_scope {
        hash_parts(&["job-dedupe", "queue", key])
    } else {
        hash_parts(&["job-dedupe", "job", job_name, key])
    }
}

/// The store key for one schedule occurrence.
pub(crate) fn occurrence_key(identity: &str, scheduled_at: i64) -> String {
    hash_parts(&[
        "job-dedupe",
        "occurrence",
        identity,
        &scheduled_at.to_string(),
    ])
}

/// The store key holding a schedule's overlap slot while an
/// occurrence is pending or running.
pub(crate) fn overlap_key(identity: &str) -> String {
    hash_parts(&["job-dedupe", "overlap", identity])
}

/// Payload fingerprint for the mismatch policy: a hash of the
/// validated payload's JSON form.
pub(crate) fn fingerprint(payload: &Value) -> String {
    hash_parts(&["job-dedupe-fingerprint", &payload.to_string()])
}

static CLAIM_COUNTER: AtomicU64 = AtomicU64::new(1);

/// A claim id unique to this process and call. It doubles as the
/// entry id a duplicate in another process reports, so it carries
/// the entry id it was minted for.
pub(crate) fn claim_id(entry_id: &str) -> String {
    format!(
        "{}:{}:{}",
        std::process::id(),
        CLAIM_COUNTER.fetch_add(1, Ordering::Relaxed),
        entry_id
    )
}

/// An external claim needs a positive pending lease; `0` (held
/// while pending) is only meaningful inside one process.
pub(crate) fn check_external_leases(jobs: &Jobs, what: &str) -> Result<(), DeclarationError> {
    for job in &jobs.jobs {
        if let Some(policy) = &job.idempotency
            && policy.retain_pending_ms == 0
        {
            return Err(DeclarationError(format!(
                "{what}: job {:?} declares idempotency with retainPendingMs 0, \
                 but an external dedupe store claim is a lease and needs a \
                 positive bound; declare retainPendingMs longer than the \
                 handler can run, or drop the external store for \
                 process-local dedupe",
                job.name
            )));
        }
    }
    Ok(())
}

pub(crate) enum ClaimOutcome {
    Claimed(DedupeClaim),
    /// The winning claim's id and payload fingerprint, if any.
    Duplicate {
        claim_id: String,
        fingerprint: Option<String>,
    },
}

/// Claim one key in the external store. A store failure is a
/// `JobError` and nothing is enqueued: dedupe that cannot record
/// its claim must not silently let the job through.
pub(crate) fn claim(
    store: &Arc<dyn JobDedupeStore>,
    key: String,
    fingerprint: Option<&str>,
    claim_id: String,
    retain_pending_ms: u64,
    retain_completed_ms: u64,
    what: &str,
) -> Result<ClaimOutcome, JobError> {
    match store.claim(&key, fingerprint, &claim_id, retain_pending_ms) {
        Ok(JobClaimOutcome::Claimed) => Ok(ClaimOutcome::Claimed(DedupeClaim {
            key,
            claim_id,
            retain_completed_ms,
        })),
        Ok(JobClaimOutcome::Duplicate(record)) => Ok(ClaimOutcome::Duplicate {
            claim_id: record.claim_id,
            fingerprint: record.fingerprint,
        }),
        Err(error) => Err(JobError(format!(
            "{what} could not record its dedupe claim ({error}); nothing was \
             enqueued, because running without the claim would silently drop \
             the deduplication guarantee"
        ))),
    }
}

/// Settle claims after an entry succeeds (`complete`) or
/// dead-letters (release). Settlement failure cannot un-run the
/// handler, so it is counted on the queue and the lease expiry
/// frees the key; it is never disguised as success of the claim.
pub(crate) fn settle(queue: &MemoryQueue, claims: &[DedupeClaim], completed: bool) {
    let Some(store) = &queue.dedupe_store else {
        return;
    };
    for claim in claims {
        let settled = if completed {
            store.complete(&claim.key, &claim.claim_id, claim.retain_completed_ms)
        } else {
            store.release(&claim.key, &claim.claim_id)
        };
        if settled.is_err() {
            queue.dedupe_settle_errors.fetch_add(1, Ordering::Relaxed);
        }
    }
}

impl MemoryQueue {
    /// The scope dedupe and overlap guarantees actually hold at:
    /// the external store's declared scope, or process scope for
    /// the queue's own entries. A deployment that needs
    /// cross-process dedupe checks this instead of assuming.
    pub fn dedupe_scope(&self) -> Scope {
        match &self.dedupe_store {
            Some(store) => store.scope(),
            None => Scope::Process,
        }
    }

    /// How many claim settlements (complete/release after a run)
    /// failed in the external store. The handler already ran, so
    /// the failure is counted here and the claim lease expiry is
    /// what frees the key.
    pub fn dedupe_settle_errors(&self) -> u64 {
        self.dedupe_settle_errors.load(Ordering::Relaxed)
    }
}
