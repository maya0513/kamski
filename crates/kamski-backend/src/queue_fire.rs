//! Schedule occurrence firing through the production path
//! (spec B-44/B-45).

use crate::jobs::{
    Delivery, JobContext, JobError, Overlap, ResolvedSchedule, validate_job_payload,
};
use crate::producer::{EnqueueOptions, EnqueueResult};
use crate::queue::{EntryState, FireResult, MemoryQueue};
use crate::queue_dedupe::{ClaimOutcome, DedupeClaim};

/// What claiming a schedule occurrence in the external dedupe
/// store decided, before anything is enqueued or run.
enum OccurrenceClaim {
    /// No external store, or both claims won; settle these with
    /// the entry (or the direct run).
    Claimed(Vec<DedupeClaim>),
    Duplicate(String),
    SkippedOverlap,
}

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
                let claims = match self.claim_occurrence(schedule, scheduled_at)? {
                    OccurrenceClaim::Claimed(claims) => claims,
                    OccurrenceClaim::Duplicate(id) => {
                        return Ok(FireResult::Duplicate { id });
                    }
                    OccurrenceClaim::SkippedOverlap => {
                        return Ok(FireResult::SkippedOverlap);
                    }
                };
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
                    crate::queue_enqueue::EnqueueOrigin {
                        schedule_id: Some(identity.to_string()),
                        scheduled_at: Some(scheduled_at),
                        dedupe_claims: claims,
                    },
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
        let claims = match self.claim_occurrence(schedule, scheduled_at)? {
            OccurrenceClaim::Claimed(claims) => claims,
            OccurrenceClaim::Duplicate(id) => return Ok(FireResult::Duplicate { id }),
            OccurrenceClaim::SkippedOverlap => return Ok(FireResult::SkippedOverlap),
        };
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
                crate::queue_dedupe::settle(self, &claims, true);
                let mut state = self.state.lock().expect("queue state is not poisoned");
                state
                    .direct_done
                    .push((schedule.identity.clone(), scheduled_at));
                Ok(FireResult::Ran)
            }
            Err(_) => {
                // Released, so the next tick fires the occurrence
                // again (spec B-44).
                crate::queue_dedupe::settle(self, &claims, false);
                Ok(FireResult::Failed)
            }
        }
    }

    /// Claim the occurrence (and, for overlap skip, the schedule's
    /// overlap slot) in the external dedupe store, so another
    /// process firing the same occurrence observes the claim
    /// (spec B-44). The occurrence claim is retained for the
    /// dead-letter retention after completion, matching how long
    /// this queue remembers the occurrence locally; the overlap
    /// claim releases on completion. Both pending leases are the
    /// dead-letter retention: an occurrence pending longer than
    /// that can be claimed again elsewhere, which is the lease
    /// limit of the guarantee.
    fn claim_occurrence(
        &self,
        schedule: &ResolvedSchedule,
        scheduled_at: i64,
    ) -> Result<OccurrenceClaim, JobError> {
        let Some(store) = &self.dedupe_store else {
            return Ok(OccurrenceClaim::Claimed(Vec::new()));
        };
        let retain = self.bounds.dead_letter_retain_ms;
        let entry_id = format!("{}@{scheduled_at}", schedule.identity);
        let what = format!("schedule {:?} occurrence", schedule.identity);
        let occurrence = crate::queue_dedupe::claim(
            store,
            crate::queue_dedupe::occurrence_key(&schedule.identity, scheduled_at),
            None,
            crate::queue_dedupe::claim_id(&entry_id),
            retain,
            retain,
            &what,
        )?;
        let mut claims = match occurrence {
            ClaimOutcome::Claimed(claim) => vec![claim],
            ClaimOutcome::Duplicate { claim_id, .. } => {
                return Ok(OccurrenceClaim::Duplicate(claim_id));
            }
        };
        if schedule.overlap == Overlap::Skip {
            let overlap = crate::queue_dedupe::claim(
                store,
                crate::queue_dedupe::overlap_key(&schedule.identity),
                None,
                crate::queue_dedupe::claim_id(&entry_id),
                retain,
                0,
                &what,
            );
            match overlap {
                Ok(ClaimOutcome::Claimed(claim)) => claims.push(claim),
                Ok(ClaimOutcome::Duplicate { .. }) => {
                    crate::queue_dedupe::settle(self, &claims, false);
                    return Ok(OccurrenceClaim::SkippedOverlap);
                }
                Err(error) => {
                    crate::queue_dedupe::settle(self, &claims, false);
                    return Err(error);
                }
            }
        }
        Ok(OccurrenceClaim::Claimed(claims))
    }
}
