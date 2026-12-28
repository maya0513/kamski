//! The memory queue's synchronous model (spec B-40..B-45): enqueue
//! with delay and idempotency, tick-driven execution with retry and
//! dead letters, occurrence firing with dedupe and overlap. Time is
//! supplied by the caller in milliseconds; timers and concurrency
//! beyond one tick batch belong to the transport.

use std::sync::Mutex;

use kamski_core::DeclarationError;
use kamski_validation::Value;

use crate::jobs::{JobError, Jobs, PayloadMismatch, validate_job_payload};
use crate::producer::{EnqueueOptions, EnqueueResult, JobProducer};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MemoryQueueBounds {
    pub concurrency: usize,
    pub max_pending: usize,
    pub dead_letter_retain_ms: u64,
}

impl Default for MemoryQueueBounds {
    fn default() -> Self {
        MemoryQueueBounds {
            concurrency: 1,
            max_pending: 1024,
            dead_letter_retain_ms: 345600000,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct DeadLetter {
    pub attempts: u32,
    pub dead_at: u64,
    pub error_name: String,
    pub id: String,
    pub idempotency_key: Option<String>,
    pub name: String,
    pub payload: Value,
    pub schedule_id: Option<String>,
    pub scheduled_at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum JobRunOutcome {
    Succeeded {
        id: String,
        name: String,
    },
    Retrying {
        id: String,
        name: String,
        attempt: u32,
        next_at: u64,
    },
    DeadLettered {
        id: String,
        name: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FireResult {
    Enqueued {
        id: String,
    },
    Duplicate {
        id: String,
    },
    SkippedOverlap,
    Ran,
    /// A direct occurrence whose handler failed; the next tick fires
    /// it again (spec B-44).
    Failed,
}

#[derive(Clone, PartialEq, Eq)]
pub(crate) enum EntryState {
    Pending,
    Running,
    Completed,
    Dead,
}

pub(crate) struct Entry {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) payload: Value,
    pub(crate) attempts: u32,
    pub(crate) due_at: u64,
    pub(crate) enqueued_at: u64,
    pub(crate) state: EntryState,
    pub(crate) idempotency_key: Option<String>,
    pub(crate) schedule_id: Option<String>,
    pub(crate) scheduled_at: Option<i64>,
    pub(crate) completed_at: Option<u64>,
}

pub(crate) struct QueueState {
    pub(crate) entries: Vec<Entry>,
    pub(crate) dead_letters: Vec<DeadLetter>,
    pub(crate) counter: u64,
    /// Direct occurrences that completed: identity + scheduled time.
    pub(crate) direct_done: Vec<(String, i64)>,
}

pub struct MemoryQueue {
    pub(crate) jobs: Jobs,
    pub(crate) bounds: MemoryQueueBounds,
    pub(crate) state: Mutex<QueueState>,
    pub(crate) run_lock: Mutex<()>,
}

impl MemoryQueue {
    pub fn new(jobs: Jobs, bounds: MemoryQueueBounds) -> Result<MemoryQueue, DeclarationError> {
        if bounds.concurrency == 0 || bounds.max_pending == 0 {
            return Err(DeclarationError(
                "memory queue concurrency and maxPending must be positive; \
                 declare bounds the queue can actually run within"
                    .into(),
            ));
        }
        if !(60000..=1209600000).contains(&bounds.dead_letter_retain_ms) {
            return Err(DeclarationError(format!(
                "memory queue deadLetterRetainMs {} is outside 60000..=1209600000; \
                 declare how long dead letter bodies are kept within that range",
                bounds.dead_letter_retain_ms
            )));
        }
        Ok(MemoryQueue {
            jobs,
            bounds,
            state: Mutex::new(QueueState {
                entries: Vec::new(),
                dead_letters: Vec::new(),
                counter: 0,
                direct_done: Vec::new(),
            }),
            run_lock: Mutex::new(()),
        })
    }

    pub fn jobs(&self) -> &Jobs {
        &self.jobs
    }

    pub(crate) fn prune(&self, state: &mut QueueState, now_ms: u64) {
        let retain = self.bounds.dead_letter_retain_ms;
        state
            .dead_letters
            .retain(|letter| now_ms.saturating_sub(letter.dead_at) < retain);
        // Completed idempotency claims release after their retention;
        // dead entries keep occurrence identity for the dead-letter
        // retention window, then go.
        state.entries.retain(|entry| {
            if entry.state == EntryState::Dead {
                return entry
                    .completed_at
                    .is_some_and(|dead_at| now_ms.saturating_sub(dead_at) < retain);
            }
            if entry.state != EntryState::Completed {
                return true;
            }
            let Some(job) = self.jobs.job(&entry.name) else {
                return false;
            };
            match (&job.idempotency, entry.completed_at) {
                (Some(policy), Some(completed_at)) => {
                    policy.retain_completed_ms > 0
                        && now_ms.saturating_sub(completed_at) < policy.retain_completed_ms
                }
                _ => false,
            }
        });
    }

    pub fn enqueue(
        &self,
        job_name: &str,
        payload: Value,
        options: EnqueueOptions,
        now_ms: u64,
    ) -> Result<EnqueueResult, JobError> {
        self.enqueue_inner(job_name, payload, options, now_ms, None, None)
    }

    pub(crate) fn enqueue_inner(
        &self,
        job_name: &str,
        payload: Value,
        options: EnqueueOptions,
        now_ms: u64,
        schedule_id: Option<String>,
        scheduled_at: Option<i64>,
    ) -> Result<EnqueueResult, JobError> {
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
                if existing.payload != payload
                    && policy.on_payload_mismatch == PayloadMismatch::Reject
                {
                    return Err(JobError(format!(
                        "idempotency key {key:?} for job {job_name:?} was already \
                         used with a different payload; use a new key for a \
                         different job"
                    )));
                }
                return Ok(EnqueueResult::Duplicate {
                    id: existing.id.clone(),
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
        });
        Ok(EnqueueResult::Enqueued {
            id,
            effective_delay_ms,
        })
    }

    pub fn pending_count(&self) -> usize {
        self.state
            .lock()
            .map(|state| {
                state
                    .entries
                    .iter()
                    .filter(|e| matches!(e.state, EntryState::Pending | EntryState::Running))
                    .count()
            })
            .unwrap_or(0)
    }

    pub fn dead_letters(&self, now_ms: u64) -> Vec<DeadLetter> {
        let mut state = self.state.lock().expect("queue state is not poisoned");
        self.prune(&mut state, now_ms);
        state.dead_letters.clone()
    }
}

fn claim_held(entry: &Entry, retain_pending_ms: u64, now_ms: u64) -> bool {
    match entry.state {
        EntryState::Pending | EntryState::Running => {
            retain_pending_ms == 0 || now_ms.saturating_sub(entry.enqueued_at) < retain_pending_ms
        }
        EntryState::Completed => true,
        EntryState::Dead => false,
    }
}

impl JobProducer for MemoryQueue {
    fn enqueue(
        &self,
        job: &str,
        payload: Value,
        options: EnqueueOptions,
        now_ms: u64,
    ) -> Result<EnqueueResult, JobError> {
        MemoryQueue::enqueue(self, job, payload, options, now_ms)
    }

    fn delay_policy(&self) -> crate::jobs::DelayPolicy {
        crate::jobs::DelayPolicy::memory()
    }

    fn dead_letters(&self, now_ms: u64) -> Option<Vec<DeadLetter>> {
        Some(MemoryQueue::dead_letters(self, now_ms))
    }

    fn pending_count(&self) -> Option<usize> {
        Some(MemoryQueue::pending_count(self))
    }

    fn drain(&self, now_ms: u64) -> Option<Vec<JobRunOutcome>> {
        Some(MemoryQueue::drain(self, now_ms))
    }
}
