/// The tick-driven job model (B-40..B-44). Execution timers and
/// queue consumers belong to the transport; the state transitions
/// (enqueue, dedupe, retry with exponential delay, dead letter,
/// schedule occurrence) are here and advance only when ticked, so
/// tests fix the clock instead of sleeping. Enqueue-side dedupe
/// reduces duplicates; it is not exactly-once (X-02), and handlers
/// must be idempotent within the lease and retention declared.

///|
struct JobEntry {
  id : String
  name : String
  payload : @json.Json
  mut attempts : Int32
  mut run_at_ms : Int64
  idempotency_key : String?
  dedupe_key : String?
  dedupe_claim_id : String?
  schedule_id : String?
  scheduled_at_ms : Int64?
}

///|
struct LocalDedupe {
  key : String
  claim_id : String
  fingerprint : String
  job_id : String
  expires_at_ms : Int64
}

///|
pub struct JobQueue {
  jobs : Array[JobDecl]
  producer : ProducerDecl
  schedules : Array[ScheduleDecl]
  dedupe_store : &@stores.JobDedupeStore?
  on_error : ((ErrorReport) -> Unit raise)?
  entries : Ref[Array[JobEntry]]
  dead : Ref[Array[DeadLetter]]
  local_dedupe : Ref[Array[LocalDedupe]]
  fired : Ref[Array[String]]
  last_tick_ms : Ref[Int64?]
  counter : Ref[Int32]
}

///|
pub fn JobQueue::new(
  jobs : Array[JobDecl],
  producer~ : ProducerDecl,
  schedules~ : Array[ScheduleDecl] = [],
  dedupe_store~ : &@stores.JobDedupeStore? = None,
  on_error~ : ((ErrorReport) -> Unit raise)? = None,
) -> Result[JobQueue, @validation.DeclarationError] {
  run_decl(() => {
    let names : Array[String] = []
    for job in jobs {
      if names.contains(job.name) {
        fail_decl(
          "duplicate_job",
          "job queue",
          "job \{job.name} is declared twice",
          "declare each job once",
        )
      }
      names.push(job.name)
      if job.idempotency is Some(_) &&
        !(producer.transport is MemoryQueue) &&
        dedupe_store is None {
        fail_decl(
          "missing_dedupe_store",
          "job \{job.name}",
          "the job declares idempotency but the \{producer.transport.to_string()} transport has no dedupe store; the key would be silently ignored",
          "declare a job dedupe store for this transport",
        )
      }
    }
    let identities : Array[String] = []
    for schedule in schedules {
      let job = match find_in(jobs, fn(job) { job.name == schedule.job }) {
        Some(job) => job
        None =>
          fail_decl(
            "unknown_job",
            "schedule \{schedule.identity()}",
            "schedule names undeclared job \{schedule.job}",
            "declare the job or fix the schedule",
          )
      }
      if identities.contains(schedule.identity()) {
        fail_decl(
          "duplicate_schedule",
          "job queue",
          "schedule identity \{schedule.identity()} is declared twice",
          "give one schedule an explicit id",
        )
      }
      identities.push(schedule.identity())
      // Schedule payloads are validated and snapshotted at
      // declaration time (B-39).
      ignore(must_decl(validate_job_payload(job, schedule.payload)))
      if schedule.delivery == DirectDelivery && job.max_attempts != 1 {
        fail_decl(
          "invalid_schedule",
          "schedule \{schedule.identity()}",
          "direct delivery runs inside the tick, so maxAttempts \{job.max_attempts} would never apply",
          "declare maxAttempts 1 for a directly delivered job, or deliver through the queue",
        )
      }
    }
    {
      jobs: jobs.copy(),
      producer,
      schedules: schedules.copy(),
      dedupe_store,
      on_error,
      entries: { val: [], },
      dead: { val: [], },
      local_dedupe: { val: [], },
      fired: { val: [], },
      last_tick_ms: { val: None, },
      counter: { val: 0, },
    }
  })
}

///|
fn JobQueue::job(self : JobQueue, name : String) -> JobDecl? {
  find_in(self.jobs, fn(job) { job.name == name })
}

///|
fn JobQueue::next_id(self : JobQueue) -> String {
  self.counter.val += 1
  "job-\{self.counter.val}-" + random_hex(6)
}

///|
fn JobQueue::report(
  self : JobQueue,
  kind : String,
  message : String,
  now_ms : Int64,
) -> Unit {
  match self.on_error {
    Some(on_error) =>
      on_error({ kind, message, method: "JOB", path: "", status: 500, }) catch {
        _ => ()
      }
    None => ()
  }
  ignore(now_ms)
}

///|
async fn JobQueue::dedupe_claim(
  self : JobQueue,
  key : String,
  fingerprint : String,
  job_id : String,
  ttl_ms : Int64,
  now_ms : Int64,
) -> Result[(@stores.JobClaimOutcome, String), JobFailure] {
  let claim_id = random_hex(16)
  match self.dedupe_store {
    Some(store) =>
      match store.claim(key, claim_id, fingerprint, job_id, ttl_ms, now_ms) {
        Ok(outcome) => Ok((outcome, claim_id))
        Err(error) => Err(JobStore(error))
      }
    None => {
      let records = self.local_dedupe.val
      match
        find_in(records, fn(record) {
          record.key == key && now_ms < record.expires_at_ms
        }) {
        Some(record) =>
          Ok(
            (
              @stores.JobClaimOutcome::Existing({
                key: record.key,
                claim_id: record.claim_id,
                fingerprint: record.fingerprint,
                job_id: record.job_id,
                created_at_ms: now_ms,
                expires_at_ms: record.expires_at_ms,
              }),
              claim_id,
            ),
          )
        None => {
          records.push({
            key,
            claim_id,
            fingerprint,
            job_id,
            expires_at_ms: now_ms + ttl_ms,
          })
          Ok((@stores.JobClaimOutcome::Won, claim_id))
        }
      }
    }
  }
}

///|
async fn JobQueue::dedupe_release(
  self : JobQueue,
  key : String,
  claim_id : String,
) -> Unit {
  match self.dedupe_store {
    Some(store) => ignore(store.release(key, claim_id))
    None => {
      let records = self.local_dedupe.val
      let kept = records.filter(fn(record) {
        !(record.key == key && record.claim_id == claim_id)
      })
      self.local_dedupe.val = kept
    }
  }
}
