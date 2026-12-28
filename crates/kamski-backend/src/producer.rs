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
