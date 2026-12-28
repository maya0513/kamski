//! Enqueue: validation, idempotency (process-local entries plus
//! the external dedupe claim when a store is plugged in), and the
//! pending bound (spec B-39/B-40/B-42).

use kamski_validation::Value;

use crate::jobs::{JobError, PayloadMismatch, validate_job_payload};
use crate::producer::{EnqueueOptions, EnqueueResult};
use crate::queue::{Entry, EntryState, MemoryQueue, claim_held};
use crate::queue_dedupe::{ClaimOutcome, DedupeClaim};

/// Where an enqueue came from: a schedule occurrence and the
/// external dedupe claims already held for it, or a plain enqueue.
#[derive(Default)]
pub(crate) struct EnqueueOrigin {
    pub(crate) schedule_id: Option<String>,
    pub(crate) scheduled_at: Option<i64>,
    pub(crate) dedupe_claims: Vec<DedupeClaim>,
}

impl MemoryQueue {
    pub fn enqueue(
        &self,
        job_name: &str,
        payload: Value,
        options: EnqueueOptions,
        now_ms: u64,
    ) -> Result<EnqueueResult, JobError> {
        self.enqueue_inner(job_name, payload, options, now_ms, EnqueueOrigin::default())
    }

    pub(crate) fn enqueue_inner(
        &self,
        job_name: &str,
        payload: Value,
        options: EnqueueOptions,
        now_ms: u64,
        origin: EnqueueOrigin,
    ) -> Result<EnqueueResult, JobError> {
        // Claims handed in by schedule firing are released unless
        // the entry takes them over; releasing twice is harmless
        // because only the winning claim id settles.
        let pre_claims = origin.dedupe_claims.clone();
        let result = self.enqueue_inner_claims(job_name, payload, options, now_ms, origin);
        if !matches!(result, Ok(EnqueueResult::Enqueued { .. })) {
            crate::queue_dedupe::settle(self, &pre_claims, false);
        }
        result
    }

    fn enqueue_inner_claims(
        &self,
        job_name: &str,
        payload: Value,
        options: EnqueueOptions,
        now_ms: u64,
        origin: EnqueueOrigin,
    ) -> Result<EnqueueResult, JobError> {
        let EnqueueOrigin {
            schedule_id,
            scheduled_at,
            mut dedupe_claims,
        } = origin;
        let job = self.jobs.job(job_name).ok_or_else(|| {
            JobError(format!(
                "job {job_name:?} is not declared; declare it before enqueueing"
            ))
        })?;
        let payload = validate_job_payload(job, &payload)?;
        match (&job.idempotency, &options.idempotency_key) {
            (Some(_), None) => {
                return Err(JobError(format!(
                    "job {job_name:?} declares idempotency, so enqueue must supply \
                     an idempotency key"
                )));
            }
            (None, Some(_)) => {
                return Err(JobError(format!(
                    "job {job_name:?} does not declare idempotency, so an \
                     idempotency key would be silently inert; remove the key or \
                     declare the policy"
                )));
            }
            _ => {}
        }
        let effective_delay_ms = crate::jobs::DelayPolicy::memory().effective(options.delay_ms)?;
        let mut state = self.state.lock().expect("queue state is not poisoned");
        self.prune(&mut state, now_ms);
        if let (Some(policy), Some(key)) = (&job.idempotency, &options.idempotency_key) {
            let existing = state.entries.iter().find(|entry| {
                entry.idempotency_key.as_deref() == Some(key.as_str())
                    && (policy.queue_scope || entry.name == job_name)
                    && entry.state != EntryState::Dead
                    && claim_held(entry, policy.retain_pending_ms, now_ms)
            });
            if let Some(existing) = existing {
                let duplicate_id = existing.id.clone();
                let mismatch = existing.payload != payload
                    && policy.on_payload_mismatch == PayloadMismatch::Reject;
                drop(state);
                crate::queue_dedupe::settle(self, &dedupe_claims, false);
                if mismatch {
                    return Err(JobError(format!(
                        "idempotency key {key:?} for job {job_name:?} was already \
                         used with a different payload; use a new key for a \
                         different job"
                    )));
                }
                return Ok(EnqueueResult::Duplicate {
                    id: duplicate_id,
                    idempotency_key: key.clone(),
                });
            }
        }
        let pending = state
            .entries
            .iter()
            .filter(|e| matches!(e.state, EntryState::Pending | EntryState::Running))
            .count();
        if pending >= self.bounds.max_pending {
            drop(state);
            crate::queue_dedupe::settle(self, &dedupe_claims, false);
            return Err(JobError(format!(
                "memory queue already holds {pending} pending jobs (maxPending \
                 {}); drain the queue or raise the bound",
                self.bounds.max_pending
            )));
        }
        state.counter += 1;
        let id = options
            .correlation_id
            .clone()
            .unwrap_or_else(|| format!("job-{}", state.counter));
        // The external claim is recorded before the entry exists,
        // under the queue lock, so a duplicate in another process
        // observes the claim even before this entry is visible.
        if let (Some(store), Some(policy), Some(key)) = (
            &self.dedupe_store,
            &job.idempotency,
            &options.idempotency_key,
        ) {
            let fingerprint = crate::queue_dedupe::fingerprint(&payload);
            let outcome = crate::queue_dedupe::claim(
                store,
                crate::queue_dedupe::job_key(policy.queue_scope, job_name, key),
                Some(&fingerprint),
                crate::queue_dedupe::claim_id(&id),
                policy.retain_pending_ms,
                policy.retain_completed_ms,
                &format!("job {job_name:?} enqueue"),
            );
            match outcome {
                Ok(ClaimOutcome::Claimed(claim)) => dedupe_claims.push(claim),
                Ok(ClaimOutcome::Duplicate {
                    claim_id: winner,
                    fingerprint: winner_fingerprint,
                }) => {
                    drop(state);
                    crate::queue_dedupe::settle(self, &dedupe_claims, false);
                    if winner_fingerprint.as_deref() != Some(fingerprint.as_str())
                        && policy.on_payload_mismatch == PayloadMismatch::Reject
                    {
                        return Err(JobError(format!(
                            "idempotency key {key:?} for job {job_name:?} was \
                             already used with a different payload; use a new \
                             key for a different job"
                        )));
                    }
                    return Ok(EnqueueResult::Duplicate {
                        id: winner,
                        idempotency_key: key.clone(),
                    });
                }
                Err(error) => {
                    drop(state);
                    crate::queue_dedupe::settle(self, &dedupe_claims, false);
                    return Err(error);
                }
            }
        }
        state.entries.push(Entry {
            id: id.clone(),
            name: job_name.to_string(),
            payload,
            attempts: 0,
            due_at: now_ms.saturating_add(effective_delay_ms),
            enqueued_at: now_ms,
            state: EntryState::Pending,
            idempotency_key: options.idempotency_key,
            schedule_id,
            scheduled_at,
            completed_at: None,
            dedupe_claims,
        });
        Ok(EnqueueResult::Enqueued {
            id,
            effective_delay_ms,
        })
    }
}
