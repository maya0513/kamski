//! The job producer contract and wrapper (spec B-40).

use std::sync::Arc;

use kamski_core::DeclarationError;
use kamski_validation::Value;

use crate::jobs::{DelayPolicy, JobError};

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct EnqueueOptions {
    pub delay_ms: u64,
    pub idempotency_key: Option<String>,
    /// Correlation id only: it may repeat and never deduplicates.
    pub correlation_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EnqueueResult {
    Enqueued { id: String, effective_delay_ms: u64 },
    Duplicate { id: String, idempotency_key: String },
}

/// The producer contract (spec B-40): `enqueue` and `delay_policy`
/// are the narrow surface; the runtime hooks are each explicitly a
/// function or `None` (the send-only choice), never silently absent.
pub trait JobProducer: Send + Sync {
    fn enqueue(
        &self,
        job: &str,
        payload: Value,
        options: EnqueueOptions,
        now_ms: u64,
    ) -> Result<EnqueueResult, JobError>;
    fn delay_policy(&self) -> DelayPolicy;
    fn dead_letters(&self, _now_ms: u64) -> Option<Vec<crate::queue::DeadLetter>> {
        None
    }
    fn pending_count(&self) -> Option<usize> {
        None
    }
    fn drain(&self, _now_ms: u64) -> Option<Vec<crate::queue::JobRunOutcome>> {
        None
    }
}

/// A producer wrapping another, overriding only `enqueue` and
/// `delay_policy` and delegating every hook (spec B-40).
type EnqueueFn =
    Arc<dyn Fn(&str, Value, EnqueueOptions, u64) -> Result<EnqueueResult, JobError> + Send + Sync>;

pub struct WrappedProducer {
    inner: Arc<dyn JobProducer>,
    enqueue: EnqueueFn,
    delay_policy: DelayPolicy,
}

pub fn wrap_job_producer<F>(
    inner: Arc<dyn JobProducer>,
    enqueue: F,
    delay_policy: DelayPolicy,
) -> Result<WrappedProducer, DeclarationError>
where
    F: Fn(&str, Value, EnqueueOptions, u64) -> Result<EnqueueResult, JobError>
        + Send
        + Sync
        + 'static,
{
    delay_policy.check()?;
    Ok(WrappedProducer {
        inner,
        enqueue: Arc::new(enqueue),
        delay_policy,
    })
}

impl JobProducer for WrappedProducer {
    fn enqueue(
        &self,
        job: &str,
        payload: Value,
        options: EnqueueOptions,
        now_ms: u64,
    ) -> Result<EnqueueResult, JobError> {
        (self.enqueue)(job, payload, options, now_ms)
    }

    fn delay_policy(&self) -> DelayPolicy {
        self.delay_policy
    }

    fn dead_letters(&self, now_ms: u64) -> Option<Vec<crate::queue::DeadLetter>> {
        self.inner.dead_letters(now_ms)
    }

    fn pending_count(&self) -> Option<usize> {
        self.inner.pending_count()
    }

    fn drain(&self, now_ms: u64) -> Option<Vec<crate::queue::JobRunOutcome>> {
        self.inner.drain(now_ms)
    }
}

/// A producer that claims idempotent-job dedupe in an external
/// `JobDedupeStore` before delegating the enqueue, for transports
/// whose own queue cannot dedupe across processes (spec B-42).
/// The declaration set is shared with the queue so the policy
/// (scope, retentions, mismatch) is read from the same declaration
/// the handler was declared with, never restated.
///
/// The claim is a lease of `retain_pending_ms`. The runtime that
/// runs the job calls `complete` or `release` when it finishes;
/// until then, and if it never does, the lease expiry is what
/// frees the key. A duplicate observed here never reaches the
/// inner producer. Schedule occurrence and overlap claims belong
/// to the queue that fires schedules (`MemoryQueue::with_dedupe_store`),
/// not to a send-only producer.
pub struct DedupingProducer {
    jobs: crate::jobs::Jobs,
    inner: Arc<dyn JobProducer>,
    store: Arc<dyn kamski_stores::JobDedupeStore>,
    claims: std::sync::Mutex<Vec<(String, crate::queue_dedupe::DedupeClaim)>>,
}

impl DedupingProducer {
    pub fn new(
        jobs: crate::jobs::Jobs,
        inner: Arc<dyn JobProducer>,
        store: Arc<dyn kamski_stores::JobDedupeStore>,
    ) -> Result<DedupingProducer, DeclarationError> {
        crate::queue_dedupe::check_external_leases(&jobs, "deduping producer")?;
        Ok(DedupingProducer {
            jobs,
            inner,
            store,
            claims: std::sync::Mutex::new(Vec::new()),
        })
    }

    /// The scope the dedupe guarantee holds at: the store's
    /// declared scope.
    pub fn dedupe_scope(&self) -> kamski_stores::Scope {
        self.store.scope()
    }

    fn take_claim(&self, job: &str, key: &str) -> Option<crate::queue_dedupe::DedupeClaim> {
        let policy = self.jobs.job(job)?.idempotency?;
        let store_key = crate::queue_dedupe::job_key(policy.queue_scope, job, key);
        let mut claims = self.claims.lock().expect("claims lock is not poisoned");
        let index = claims.iter().position(|(k, _)| *k == store_key)?;
        Some(claims.remove(index).1)
    }

    /// Record completion for a job this producer enqueued, keeping
    /// the claim for the declared completed retention. Answers
    /// `false` when no live claim is held here (already settled,
    /// or the lease was taken over); the store's own verdict is
    /// the same shape.
    pub fn complete(&self, job: &str, key: &str) -> Result<bool, JobError> {
        let Some(claim) = self.take_claim(job, key) else {
            return Ok(false);
        };
        self.store
            .complete(&claim.key, &claim.claim_id, claim.retain_completed_ms)
            .map_err(|error| {
                JobError(format!(
                    "job {job:?} dedupe completion could not be recorded ({error}); \
                     the claim lease expiry will free the key"
                ))
            })
    }

    /// Release a claim without completing, for example when the
    /// job dead-lettered, so it can be enqueued again at once.
    pub fn release(&self, job: &str, key: &str) -> Result<bool, JobError> {
        let Some(claim) = self.take_claim(job, key) else {
            return Ok(false);
        };
        self.store
            .release(&claim.key, &claim.claim_id)
            .map_err(|error| {
                JobError(format!(
                    "job {job:?} dedupe release could not be recorded ({error}); \
                 the claim lease expiry will free the key"
                ))
            })
    }
}

impl JobProducer for DedupingProducer {
    fn enqueue(
        &self,
        job: &str,
        payload: Value,
        options: EnqueueOptions,
        now_ms: u64,
    ) -> Result<EnqueueResult, JobError> {
        let Some(decl) = self.jobs.job(job) else {
            // Let the inner producer answer for undeclared jobs the
            // same way it would without this wrapper.
            return self.inner.enqueue(job, payload, options, now_ms);
        };
        let Some(policy) = decl.idempotency else {
            return self.inner.enqueue(job, payload, options, now_ms);
        };
        let Some(key) = options.idempotency_key.clone() else {
            return Err(JobError(format!(
                "job {job:?} declares idempotency, so enqueue must supply an \
                 idempotency key"
            )));
        };
        let validated = crate::jobs::validate_job_payload(decl, &payload)?;
        let fingerprint = crate::queue_dedupe::fingerprint(&validated);
        let store_key = crate::queue_dedupe::job_key(policy.queue_scope, job, &key);
        let outcome = crate::queue_dedupe::claim(
            &self.store,
            store_key.clone(),
            Some(&fingerprint),
            crate::queue_dedupe::claim_id(job),
            policy.retain_pending_ms,
            policy.retain_completed_ms,
            &format!("job {job:?} enqueue"),
        )?;
        let claim = match outcome {
            crate::queue_dedupe::ClaimOutcome::Claimed(claim) => claim,
            crate::queue_dedupe::ClaimOutcome::Duplicate {
                claim_id: winner,
                fingerprint: winner_fingerprint,
            } => {
                if winner_fingerprint.as_deref() != Some(fingerprint.as_str())
                    && policy.on_payload_mismatch == crate::jobs::PayloadMismatch::Reject
                {
                    return Err(JobError(format!(
                        "idempotency key {key:?} for job {job:?} was already used \
                         with a different payload; use a new key for a different job"
                    )));
                }
                return Ok(EnqueueResult::Duplicate {
                    id: winner,
                    idempotency_key: key,
                });
            }
        };
        match self.inner.enqueue(job, payload, options, now_ms) {
            Ok(result) => {
                self.claims
                    .lock()
                    .expect("claims lock is not poisoned")
                    .push((store_key, claim));
                Ok(result)
            }
            Err(error) => {
                // Nothing was enqueued; the claim must not block a
                // retry.
                let _ = self.store.release(&claim.key, &claim.claim_id);
                Err(error)
            }
        }
    }

    fn delay_policy(&self) -> DelayPolicy {
        self.inner.delay_policy()
    }

    fn dead_letters(&self, now_ms: u64) -> Option<Vec<crate::queue::DeadLetter>> {
        self.inner.dead_letters(now_ms)
    }

    fn pending_count(&self) -> Option<usize> {
        self.inner.pending_count()
    }

    fn drain(&self, now_ms: u64) -> Option<Vec<crate::queue::JobRunOutcome>> {
        self.inner.drain(now_ms)
    }
}
