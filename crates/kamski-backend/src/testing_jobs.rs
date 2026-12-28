//! The jobs half of the testing harness (spec B-45): a memory
//! queue plus an explicit millisecond clock. Firing goes through
//! the production occurrence path, dedupe and overlap included.

use kamski_core::DeclarationError;
use kamski_validation::Value;

use crate::jobs::{JobError, Jobs};
use crate::producer::{EnqueueOptions, EnqueueResult};
use crate::queue::{DeadLetter, FireResult, JobRunOutcome, MemoryQueue, MemoryQueueBounds};

/// A jobs harness: a memory queue plus an explicit millisecond
/// clock (spec B-45). Firing goes through the production
/// occurrence path, dedupe and overlap included.
pub struct JobsHarness {
    queue: MemoryQueue,
    now_ms: u64,
}

impl JobsHarness {
    pub fn new(jobs: Jobs) -> Result<JobsHarness, DeclarationError> {
        Ok(JobsHarness {
            queue: MemoryQueue::new(jobs, MemoryQueueBounds::default())?,
            now_ms: 0,
        })
    }

    /// Wrap an already-built queue, for example one with an
    /// external dedupe store plugged in.
    pub fn with_queue(queue: MemoryQueue) -> JobsHarness {
        JobsHarness { queue, now_ms: 0 }
    }

    pub fn queue(&self) -> &MemoryQueue {
        &self.queue
    }

    pub fn now_ms(&self) -> u64 {
        self.now_ms
    }

    pub fn set_now_ms(&mut self, now_ms: u64) {
        self.now_ms = now_ms;
    }

    pub fn advance_ms(&mut self, ms: u64) {
        self.now_ms = self.now_ms.saturating_add(ms);
    }

    pub fn enqueue(
        &self,
        job: &str,
        payload: Value,
        options: EnqueueOptions,
    ) -> Result<EnqueueResult, JobError> {
        self.queue.enqueue(job, payload, options, self.now_ms)
    }

    /// Fire one declared schedule occurrence through the
    /// production path at the harness clock.
    pub fn fire_schedule(&self, identity: &str, scheduled_at: i64) -> Result<FireResult, JobError> {
        self.queue
            .fire_schedule(identity, scheduled_at, self.now_ms)
    }

    /// Fire every schedule declared with this cron expression at
    /// `scheduled_at`, in declaration order, answering each
    /// schedule's identity with its result. No schedule carrying
    /// the expression is an error naming it, never an empty
    /// success a test could mistake for firing.
    pub fn fire_cron(
        &self,
        cron: &str,
        scheduled_at: i64,
    ) -> Result<Vec<(String, FireResult)>, JobError> {
        let identities: Vec<String> = self
            .queue
            .jobs()
            .schedules
            .iter()
            .filter(|schedule| schedule.cron.source() == cron)
            .map(|schedule| schedule.identity.clone())
            .collect();
        if identities.is_empty() {
            return Err(JobError(format!(
                "no schedule declares cron {cron:?}; fire a declared schedule \
                 by identity, or declare the expression first"
            )));
        }
        identities
            .into_iter()
            .map(|identity| {
                self.fire_schedule(&identity, scheduled_at)
                    .map(|result| (identity, result))
            })
            .collect()
    }

    pub fn tick(&self) -> Vec<JobRunOutcome> {
        self.queue.tick(self.now_ms)
    }

    pub fn drain(&self) -> Vec<JobRunOutcome> {
        self.queue.drain(self.now_ms)
    }

    pub fn pending_count(&self) -> usize {
        self.queue.pending_count()
    }

    pub fn dead_letters(&self) -> Vec<DeadLetter> {
        self.queue.dead_letters(self.now_ms)
    }
}
