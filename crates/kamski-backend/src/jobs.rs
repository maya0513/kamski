//! Background jobs: declarations, schedules, and the producer
//! contract (spec B-39..B-45). The core owns validation, occurrence
//! identity, and queue state transitions; timers and asynchronous
//! execution belong to the transport (Q-10). The memory queue's
//! synchronous model is in `queue`.

use std::sync::Arc;

use kamski_core::DeclarationError;
use kamski_validation::{Schema, Value, validate};

use crate::cron::CronExpr;

pub const MAX_JOB_PAYLOAD_BYTES: usize = 131072;
pub const MAX_MEMORY_DELAY_MS: u64 = 2147483647;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct JobError(pub String);

impl std::fmt::Display for JobError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for JobError {}

/// What a job handler sees beside its payload (spec B-42/B-44).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct JobContext {
    pub id: String,
    pub name: String,
    pub attempt: u32,
    pub idempotency_key: Option<String>,
    pub schedule_id: Option<String>,
    pub scheduled_at: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PayloadMismatch {
    Reject,
    Duplicate,
}

/// Job idempotency policy (spec B-42). Deduplication is enqueue-side
/// only and is not exactly-once execution.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct JobIdempotency {
    /// `true`: the key is shared across jobs; `false`: per job.
    pub queue_scope: bool,
    pub retain_pending_ms: u64,
    pub retain_completed_ms: u64,
    pub on_payload_mismatch: PayloadMismatch,
}

pub(crate) type JobHandler = Arc<dyn Fn(&Value, &JobContext) -> Result<(), String> + Send + Sync>;

#[derive(Clone)]
pub struct JobDecl {
    pub name: String,
    pub payload: Schema,
    pub max_attempts: u32,
    pub retry_delay_ms: Option<u64>,
    pub idempotency: Option<JobIdempotency>,
    pub(crate) handler: JobHandler,
}

impl JobDecl {
    pub fn new<F>(name: &str, payload: Schema, handler: F) -> JobDecl
    where
        F: Fn(&Value, &JobContext) -> Result<(), String> + Send + Sync + 'static,
    {
        JobDecl {
            name: name.to_string(),
            payload,
            max_attempts: 1,
            retry_delay_ms: None,
            idempotency: None,
            handler: Arc::new(handler),
        }
    }

    pub fn max_attempts(mut self, max_attempts: u32) -> JobDecl {
        self.max_attempts = max_attempts;
        self
    }

    pub fn retry_delay_ms(mut self, retry_delay_ms: u64) -> JobDecl {
        self.retry_delay_ms = Some(retry_delay_ms);
        self
    }

    pub fn idempotency(mut self, idempotency: JobIdempotency) -> JobDecl {
        self.idempotency = Some(idempotency);
        self
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Delivery {
    Queue,
    Direct,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Overlap {
    Allow,
    Skip,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CatchUp {
    Skip,
    Latest,
}

/// One cron schedule for one job (spec B-43/B-44). `timeZone: "UTC"`
/// must be declared explicitly.
pub struct Schedule {
    pub id: Option<String>,
    pub job: String,
    pub cron: String,
    pub time_zone: Option<String>,
    pub payload: Value,
    pub delivery: Delivery,
    pub overlap: Overlap,
    pub catch_up: CatchUp,
}

impl Schedule {
    pub fn new(job: &str, cron: &str, payload: Value) -> Schedule {
        Schedule {
            id: None,
            job: job.to_string(),
            cron: cron.to_string(),
            time_zone: None,
            payload,
            delivery: Delivery::Queue,
            overlap: Overlap::Allow,
            catch_up: CatchUp::Skip,
        }
    }

    pub fn id(mut self, id: &str) -> Schedule {
        self.id = Some(id.to_string());
        self
    }

    pub fn time_zone(mut self, time_zone: &str) -> Schedule {
        self.time_zone = Some(time_zone.to_string());
        self
    }

    pub fn delivery(mut self, delivery: Delivery) -> Schedule {
        self.delivery = delivery;
        self
    }

    pub fn overlap(mut self, overlap: Overlap) -> Schedule {
        self.overlap = overlap;
        self
    }

    pub fn catch_up(mut self, catch_up: CatchUp) -> Schedule {
        self.catch_up = catch_up;
        self
    }

    /// The occurrence identity: the declared id, or `<job>:<cron>`.
    pub fn identity(&self) -> String {
        self.id
            .clone()
            .unwrap_or_else(|| format!("{}:{}", self.job, self.cron))
    }
}

#[derive(Clone)]
pub(crate) struct ResolvedSchedule {
    pub identity: String,
    pub job: String,
    pub cron: CronExpr,
    pub payload: Value,
    pub delivery: Delivery,
    pub overlap: Overlap,
    pub catch_up: CatchUp,
}

/// A validated set of job and schedule declarations. Cloneable so
/// a queue and a producer wrapper can share one declaration set.
#[derive(Clone)]
pub struct Jobs {
    pub(crate) jobs: Vec<JobDecl>,
    pub(crate) schedules: Vec<ResolvedSchedule>,
}

impl Jobs {
    pub fn declare(jobs: Vec<JobDecl>, schedules: Vec<Schedule>) -> Result<Jobs, DeclarationError> {
        let mut names: Vec<&str> = Vec::new();
        for job in &jobs {
            if job.name.is_empty()
                || job
                    .name
                    .chars()
                    .any(|c| c.is_whitespace() || c.is_control())
            {
                return Err(DeclarationError(format!(
                    "job name {:?} is empty or carries whitespace; name each job \
                     with one token",
                    job.name
                )));
            }
            if names.contains(&job.name.as_str()) {
                return Err(DeclarationError(format!(
                    "job {:?} is declared twice; keep one declaration per name",
                    job.name
                )));
            }
            names.push(&job.name);
            if job.payload.contains_coerce() || job.payload.contains_file() {
                return Err(DeclarationError(format!(
                    "job {:?} payload schema transforms its input (coerce or \
                     file); the payload schema describes the wire payload itself, \
                     so declare the stored shape",
                    job.name
                )));
            }
            if !job.payload.is_described() {
                return Err(DeclarationError(format!(
                    "job {:?} payload schema has no description; declare it with \
                     described schemas so enqueue can check the wire shape",
                    job.name
                )));
            }
            if job.max_attempts == 0 {
                return Err(DeclarationError(format!(
                    "job {:?} maxAttempts is 0; declare at least 1 attempt",
                    job.name
                )));
            }
        }
        let mut identities: Vec<String> = Vec::new();
        let mut resolved = Vec::new();
        for schedule in schedules {
            let identity = schedule.identity();
            if identities.contains(&identity) {
                return Err(DeclarationError(format!(
                    "schedule identity {identity:?} is declared twice; give one \
                     schedule an explicit id so occurrences stay distinct"
                )));
            }
            identities.push(identity.clone());
            let Some(job) = jobs.iter().find(|j| j.name == schedule.job) else {
                return Err(DeclarationError(format!(
                    "schedule {identity:?} names undeclared job {:?}; declare the \
                     job or fix the schedule",
                    schedule.job
                )));
            };
            let Some(time_zone) = &schedule.time_zone else {
                return Err(DeclarationError(format!(
                    "schedule {identity:?} declares no time zone; declare \
                     timeZone \"UTC\" — cron expressions always run in UTC"
                )));
            };
            let cron = CronExpr::parse_with_time_zone(&schedule.cron, time_zone)?;
            // The schedule payload is snapshotted and validated at
            // declaration time (spec B-39).
            let payload = validate_job_payload(job, &schedule.payload).map_err(|error| {
                DeclarationError(format!("schedule {identity:?} payload is invalid: {error}"))
            })?;
            if schedule.delivery == Delivery::Direct
                && (job.max_attempts != 1 || job.retry_delay_ms.is_some())
            {
                return Err(DeclarationError(format!(
                    "schedule {identity:?} delivers directly but job {:?} declares \
                     retries; a direct schedule's next tick is the retry, so set \
                     maxAttempts 1 and drop retryDelayMs, or deliver through the queue",
                    job.name
                )));
            }
            resolved.push(ResolvedSchedule {
                identity,
                job: schedule.job.clone(),
                cron,
                payload,
                delivery: schedule.delivery,
                overlap: schedule.overlap,
                catch_up: schedule.catch_up,
            });
        }
        Ok(Jobs {
            jobs,
            schedules: resolved,
        })
    }

    pub fn job(&self, name: &str) -> Option<&JobDecl> {
        self.jobs.iter().find(|job| job.name == name)
    }

    pub fn schedule_identities(&self) -> Vec<&str> {
        self.schedules.iter().map(|s| s.identity.as_str()).collect()
    }

    /// The next firing of a schedule after `epoch_seconds`.
    pub fn next_occurrence(&self, identity: &str, epoch_seconds: i64) -> Option<i64> {
        self.schedules
            .iter()
            .find(|s| s.identity == identity)
            .and_then(|s| s.cron.next_after(epoch_seconds))
    }

    /// Occurrences a runner starting at `now` should fire for the
    /// window since `last_tick`, under the catch-up policy
    /// (spec B-44): `skip` fires none of the missed ones, `latest`
    /// fires the most recent missed one once.
    pub fn catch_up_occurrences(&self, identity: &str, last_tick: i64, now: i64) -> Vec<i64> {
        let Some(schedule) = self.schedules.iter().find(|s| s.identity == identity) else {
            return Vec::new();
        };
        match schedule.catch_up {
            CatchUp::Skip => Vec::new(),
            CatchUp::Latest => schedule
                .cron
                .previous_before(now + 1)
                .filter(|at| *at > last_tick)
                .into_iter()
                .collect(),
        }
    }
}

/// Validate a payload at enqueue/schedule/run time: JSON data only,
/// within the byte cap, against the declared schema (spec B-39).
/// The validated value is the snapshot that travels.
pub(crate) fn validate_job_payload(job: &JobDecl, payload: &Value) -> Result<Value, JobError> {
    let encoded = serde_json::to_vec(payload).map_err(|_| {
        JobError(format!(
            "job {:?} payload is not JSON data; pass an identifier and load the \
             data in the handler",
            job.name
        ))
    })?;
    if encoded.len() > MAX_JOB_PAYLOAD_BYTES {
        return Err(JobError(format!(
            "job {:?} payload is {} bytes, over the {MAX_JOB_PAYLOAD_BYTES} byte \
             message limit; pass an identifier and load the data in the handler",
            job.name,
            encoded.len()
        )));
    }
    validate(&job.payload, payload).map_err(|issues| {
        let codes: Vec<&str> = issues.iter().map(|issue| issue.code).collect();
        JobError(format!(
            "job {:?} payload failed validation ({})",
            job.name,
            codes.join(", ")
        ))
    })
}

/// How a queue rounds and caps enqueue delays (spec B-40).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DelayPolicy {
    pub max_delay_ms: u64,
    /// Delays round up to a whole multiple of this many milliseconds.
    pub round_up_ms: u64,
}

impl DelayPolicy {
    pub fn memory() -> DelayPolicy {
        DelayPolicy {
            max_delay_ms: MAX_MEMORY_DELAY_MS,
            round_up_ms: 1,
        }
    }

    pub fn check(&self) -> Result<(), DeclarationError> {
        if self.round_up_ms == 0 {
            return Err(DeclarationError(
                "delayPolicy roundUpMs is 0; declare a rounding of at least 1ms".into(),
            ));
        }
        Ok(())
    }

    pub(crate) fn effective(&self, delay_ms: u64) -> Result<u64, JobError> {
        if delay_ms > self.max_delay_ms {
            return Err(JobError(format!(
                "delay {delay_ms}ms exceeds this queue's delayPolicy maximum of \
                 {}ms; enqueue with a shorter delay",
                self.max_delay_ms
            )));
        }
        Ok(delay_ms.div_ceil(self.round_up_ms) * self.round_up_ms)
    }
}
