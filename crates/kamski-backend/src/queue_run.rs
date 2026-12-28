//! Tick-driven execution: retry with exponential delay, dead
//! letters, and deterministic payload failures (spec B-39/B-41).

use crate::jobs::{JobContext, validate_job_payload};
use crate::queue::{DeadLetter, EntryState, JobRunOutcome, MemoryQueue};

impl MemoryQueue {
    /// Run due jobs, at most `concurrency` in this tick. Failures
    /// retry with exponential delay until `maxAttempts`, then dead
    /// letter (spec B-41). A payload that fails validation at run
    /// time is deterministic: dead letter without retry (B-39).
    pub fn tick(&self, now_ms: u64) -> Vec<JobRunOutcome> {
        let _guard = self
            .run_lock
            .lock()
            .expect("queue run lock is not poisoned");
        self.tick_locked(now_ms)
    }

    fn tick_locked(&self, now_ms: u64) -> Vec<JobRunOutcome> {
        let mut outcomes = Vec::new();
        for _ in 0..self.bounds.concurrency {
            let Some(index) = self.next_due(now_ms) else {
                break;
            };
            outcomes.push(self.run_one(index, now_ms));
        }
        outcomes
    }

    /// Tick until nothing is due at `now_ms`.
    pub fn drain(&self, now_ms: u64) -> Vec<JobRunOutcome> {
        let _guard = self
            .run_lock
            .lock()
            .expect("queue run lock is not poisoned");
        let mut outcomes = Vec::new();
        loop {
            let batch = self.tick_locked(now_ms);
            if batch.is_empty() {
                return outcomes;
            }
            outcomes.extend(batch);
        }
    }

    fn next_due(&self, now_ms: u64) -> Option<usize> {
        let mut state = self.state.lock().expect("queue state is not poisoned");
        self.prune(&mut state, now_ms);
        let index = state
            .entries
            .iter()
            .position(|e| e.state == EntryState::Pending && e.due_at <= now_ms)?;
        state.entries[index].state = EntryState::Running;
        state.entries[index].attempts += 1;
        Some(index)
    }

    fn run_one(&self, index: usize, now_ms: u64) -> JobRunOutcome {
        let (id, name, payload, attempt, context) = {
            let state = self.state.lock().expect("queue state is not poisoned");
            let entry = &state.entries[index];
            (
                entry.id.clone(),
                entry.name.clone(),
                entry.payload.clone(),
                entry.attempts,
                JobContext {
                    id: entry.id.clone(),
                    name: entry.name.clone(),
                    attempt: entry.attempts,
                    idempotency_key: entry.idempotency_key.clone(),
                    schedule_id: entry.schedule_id.clone(),
                    scheduled_at: entry.scheduled_at,
                },
            )
        };
        let job = self.jobs.job(&name).expect("enqueued jobs are declared");
        let result = validate_job_payload(job, &payload)
            .map_err(|error| error.0)
            .and_then(|payload| {
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    (job.handler)(&payload, &context)
                }))
                .unwrap_or_else(|_| Err("handler panicked".to_string()))
            });
        let mut state = self.state.lock().expect("queue state is not poisoned");
        let claims = state.entries[index].dedupe_claims.clone();
        let outcome = match result {
            Ok(()) => {
                state.entries[index].state = EntryState::Completed;
                state.entries[index].completed_at = Some(now_ms);
                JobRunOutcome::Succeeded { id, name }
            }
            Err(_) if attempt < job.max_attempts => {
                let base = job.retry_delay_ms.unwrap_or(0);
                let delay = base.saturating_mul(1u64 << (attempt - 1).min(20));
                let next_at = now_ms.saturating_add(delay);
                state.entries[index].state = EntryState::Pending;
                state.entries[index].due_at = next_at;
                JobRunOutcome::Retrying {
                    id,
                    name,
                    attempt,
                    next_at,
                }
            }
            Err(error_name) => {
                let entry = &mut state.entries[index];
                entry.state = EntryState::Dead;
                entry.completed_at = Some(now_ms);
                let letter = DeadLetter {
                    attempts: attempt,
                    dead_at: now_ms,
                    error_name,
                    id: entry.id.clone(),
                    idempotency_key: entry.idempotency_key.clone(),
                    name: entry.name.clone(),
                    payload: entry.payload.clone(),
                    schedule_id: entry.schedule_id.clone(),
                    scheduled_at: entry.scheduled_at,
                };
                state.dead_letters.push(letter);
                JobRunOutcome::DeadLettered { id, name }
            }
        };
        drop(state);
        // Success records the completed retention; a dead letter
        // releases at once so the job can be enqueued again
        // (spec B-42). A retry keeps its claims.
        match outcome {
            JobRunOutcome::Succeeded { .. } => crate::queue_dedupe::settle(self, &claims, true),
            JobRunOutcome::DeadLettered { .. } => crate::queue_dedupe::settle(self, &claims, false),
            JobRunOutcome::Retrying { .. } => {}
        }
        outcome
    }
}
