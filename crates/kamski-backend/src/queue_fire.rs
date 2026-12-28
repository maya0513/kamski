//! Schedule occurrence firing through the production path
//! (spec B-44/B-45).

use crate::jobs::{Delivery, JobContext, JobError, Overlap, validate_job_payload};
use crate::producer::{EnqueueOptions, EnqueueResult};
use crate::queue::{EntryState, FireResult, MemoryQueue};

impl MemoryQueue {
    /// Fire one schedule occurrence through the production path
    /// (spec B-44/B-45): the same occurrence twice is a duplicate,
    /// overlap skip drops while an earlier occurrence is pending or
    /// running, and a direct schedule runs in this call.
    pub fn fire_schedule(
        &self,
        identity: &str,
        scheduled_at: i64,
        now_ms: u64,
    ) -> Result<FireResult, JobError> {
        let schedule = self
            .jobs
            .schedules
            .iter()
            .find(|s| s.identity == identity)
            .ok_or_else(|| {
                JobError(format!(
                    "schedule {identity:?} is not declared; declare it before firing"
                ))
            })?;
        if !schedule.cron.matches(scheduled_at) {
            return Err(JobError(format!(
                "scheduled time {scheduled_at} does not match cron {:?} for \
                 schedule {identity:?}; fire an occurrence the expression names",
                schedule.cron.source()
            )));
        }
        match schedule.delivery {
            Delivery::Direct => self.fire_direct(schedule, scheduled_at),
            Delivery::Queue => {
                {
                    let state = self.state.lock().expect("queue state is not poisoned");
                    if let Some(existing) = state.entries.iter().find(|entry| {
                        entry.schedule_id.as_deref() == Some(identity)
                            && entry.scheduled_at == Some(scheduled_at)
                            && entry.state != EntryState::Dead
                    }) {
                        return Ok(FireResult::Duplicate {
                            id: existing.id.clone(),
                        });
                    }
                    if schedule.overlap == Overlap::Skip
                        && state.entries.iter().any(|entry| {
                            entry.schedule_id.as_deref() == Some(identity)
                                && matches!(entry.state, EntryState::Pending | EntryState::Running)
                        })
                    {
                        return Ok(FireResult::SkippedOverlap);
                    }
                }
                let job = self.jobs.job(&schedule.job).expect("schedules name jobs");
                let options = EnqueueOptions {
                    delay_ms: 0,
                    idempotency_key: job
                        .idempotency
                        .map(|_| format!("{identity}@{scheduled_at}")),
                    correlation_id: None,
                };
                match self.enqueue_inner(
                    &schedule.job,
                    schedule.payload.clone(),
                    options,
                    now_ms,
                    Some(identity.to_string()),
                    Some(scheduled_at),
                )? {
                    EnqueueResult::Enqueued { id, .. } => Ok(FireResult::Enqueued { id }),
                    EnqueueResult::Duplicate { id, .. } => Ok(FireResult::Duplicate { id }),
                }
            }
        }
    }

    fn fire_direct(
        &self,
        schedule: &crate::jobs::ResolvedSchedule,
        scheduled_at: i64,
    ) -> Result<FireResult, JobError> {
        {
            let state = self.state.lock().expect("queue state is not poisoned");
            if state
                .direct_done
                .contains(&(schedule.identity.clone(), scheduled_at))
            {
                return Ok(FireResult::Duplicate {
                    id: format!("{}@{scheduled_at}", schedule.identity),
                });
            }
        }
        let job = self.jobs.job(&schedule.job).expect("schedules name jobs");
        let context = JobContext {
            id: format!("{}@{scheduled_at}", schedule.identity),
            name: schedule.job.clone(),
            attempt: 1,
            idempotency_key: job
                .idempotency
                .map(|_| format!("{}@{scheduled_at}", schedule.identity)),
            schedule_id: Some(schedule.identity.clone()),
            scheduled_at: Some(scheduled_at),
        };
        let result = validate_job_payload(job, &schedule.payload)
            .map_err(|error| error.0)
            .and_then(|payload| {
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    (job.handler)(&payload, &context)
                }))
                .unwrap_or_else(|_| Err("handler panicked".to_string()))
            });
        match result {
            Ok(()) => {
                let mut state = self.state.lock().expect("queue state is not poisoned");
                state
                    .direct_done
                    .push((schedule.identity.clone(), scheduled_at));
                Ok(FireResult::Ran)
            }
            Err(_) => Ok(FireResult::Failed),
        }
    }
}
