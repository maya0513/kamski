/// Schedule firing and queue inspection (B-44, B-45). Manual firing
/// goes through the same occurrence path as tick: dedupe and
/// overlap rules apply identically, and the result is discriminated.

///|
async fn JobQueue::fire_occurrence(
  self : JobQueue,
  schedule : ScheduleDecl,
  scheduled_at_ms : Int64,
  now_ms : Int64,
) -> Result[FireResult, JobFailure] {
  let occurrence = schedule.identity() + "@\{scheduled_at_ms}"
  if self.fired.val.contains(occurrence) {
    return Ok(DuplicateFire)
  }
  if schedule.overlap == SkipOverlap &&
    self.entries.val.any(fn(entry) {
      entry.schedule_id == Some(schedule.identity())
    }) {
    self.fired.val.push(occurrence)
    return Ok(DroppedOverlap)
  }
  match self.job(schedule.job) {
    Some(_) => ()
    None =>
      return Err(
        JobDeclaration(
          decl_error(
            "unknown_job",
            "schedule \{schedule.identity()}",
            "schedule names undeclared job \{schedule.job}",
            "declare the job or fix the schedule",
          ),
        ),
      )
  }
  // Occurrence identity dedupes across processes when a dedupe
  // store is declared; without one the guarantee is this process
  // only, which is stated rather than implied (B-44).
  match self.dedupe_store {
    Some(_) => {
      let key = sha256_hex(@utf8.encode("occurrence\n" + occurrence))
      let fingerprint = sha256_hex(
        @utf8.encode(canonical_json(schedule.payload)),
      )
      match
        self.dedupe_claim(key, fingerprint, occurrence, 86400000L * 7L, now_ms) {
        Err(failure) => return Err(failure)
        Ok((@stores.JobClaimOutcome::Existing(_), _)) => {
          self.fired.val.push(occurrence)
          return Ok(DuplicateFire)
        }
        Ok((@stores.JobClaimOutcome::Won, _)) => ()
      }
    }
    None => ()
  }
  self.fired.val.push(occurrence)
  match schedule.delivery {
    DirectDelivery => {
      let entry : JobEntry = {
        id: self.next_id(),
        name: schedule.job,
        payload: @validation.clone_json(schedule.payload),
        attempts: 0,
        run_at_ms: now_ms,
        idempotency_key: Some(occurrence),
        dedupe_key: None,
        dedupe_claim_id: None,
        schedule_id: Some(schedule.identity()),
        scheduled_at_ms: Some(scheduled_at_ms),
      }
      ignore(self.run_entry(entry, now_ms))
      Ok(Fired(entry.id))
    }
    QueueDelivery =>
      match self.producer.transport {
        MemoryQueue =>
          match
            self.enqueue_internal(
              schedule.job,
              schedule.payload,
              Some(occurrence),
              0L,
              now_ms,
              Some(schedule.identity()),
              Some(scheduled_at_ms),
            ) {
            Ok(Enqueued(id, _)) => Ok(Fired(id))
            Ok(DuplicateEnqueue(_)) => Ok(DuplicateFire)
            Err(failure) => Err(failure)
          }
        _ => {
          let envelope : JobEnvelope = {
            id: self.next_id(),
            name: schedule.job,
            payload: @validation.clone_json(schedule.payload),
            idempotency_key: Some(occurrence),
            schedule_id: Some(schedule.identity()),
            scheduled_at_ms: Some(scheduled_at_ms),
            delay_ms: 0L,
          }
          let sent = try {
            match self.producer.hooks.enqueue_occurrence {
              Some(hook) => {
                hook(envelope)
                Ok(())
              }
              None =>
                match self.producer.send {
                  Some(send) => send(envelope)
                  None => Err("producer declares no send function")
                }
            }
          } catch {
            error => Err("\{error}")
          }
          match sent {
            Ok(_) => Ok(Fired(envelope.id))
            Err(message) => Err(JobSend(message))
          }
        }
      }
  }
}

///|
/// Fires one schedule now, through the production occurrence path.
pub async fn JobQueue::fire_schedule(
  self : JobQueue,
  identity : String,
  now_ms : Int64,
) -> Result[FireResult, JobFailure] {
  match
    find_in(self.schedules, fn(schedule) { schedule.identity() == identity }) {
    Some(schedule) => self.fire_occurrence(schedule, now_ms, now_ms)
    None =>
      Err(
        JobDeclaration(
          decl_error(
            "unknown_schedule",
            "job queue",
            "schedule \{identity} is not declared",
            "fire a declared schedule by its identity",
          ),
        ),
      )
  }
}

///|
/// Fires every schedule declared with this cron expression, through
/// the production occurrence path.
pub async fn JobQueue::fire_cron(
  self : JobQueue,
  cron_source : String,
  now_ms : Int64,
) -> Result[Array[FireResult], JobFailure] {
  let matching = self.schedules.filter(fn(schedule) {
    schedule.cron.source() == cron_source
  })
  if matching.is_empty() {
    return Err(
      JobDeclaration(
        decl_error(
          "unknown_schedule",
          "job queue",
          "no schedule declares cron \{cron_source}",
          "fire a declared cron expression",
        ),
      ),
    )
  }
  let results : Array[FireResult] = []
  for schedule in matching {
    match self.fire_occurrence(schedule, now_ms, now_ms) {
      Ok(result) => results.push(result)
      Err(failure) => return Err(failure)
    }
  }
  Ok(results)
}

///|
pub async fn JobQueue::dead_letters(
  self : JobQueue,
) -> Result[Array[DeadLetter], JobFailure] {
  match self.producer.transport {
    MemoryQueue => Ok(self.dead.val.copy())
    _ =>
      match self.producer.hooks.dead_letters {
        Some(hook) => {
          let letters = hook() catch {
            error => return Err(JobSend("\{error}"))
          }
          let parsed : Array[DeadLetter] = []
          for letter in letters {
            match parse_dead_letter(letter) {
              Some(dead) => parsed.push(dead)
              None =>
                return Err(
                  JobSend(
                    "the deadLetters producer hook returned a letter outside the B-41 shape; no field is defaulted",
                  ),
                )
            }
          }
          Ok(parsed)
        }
        None =>
          Err(
            JobSend(
              "the deadLetters producer hook is null; this queue is send-only for dead letters",
            ),
          )
      }
  }
}

///|
/// Parses one dead letter in the exact B-41 wire shape. A missing
/// or mistyped field rejects the letter instead of defaulting it.
fn parse_dead_letter(letter : @json.Json) -> DeadLetter? {
  guard json_number(@validation.json_field(letter, "attempts"))
    is Some(attempts) else {
    return None
  }
  guard json_number(@validation.json_field(letter, "deadAt")) is Some(dead_at) else {
    return None
  }
  guard json_string(@validation.json_field(letter, "errorName"))
    is Some(error_name) else {
    return None
  }
  guard json_string(@validation.json_field(letter, "id")) is Some(id) else {
    return None
  }
  guard json_string(@validation.json_field(letter, "name")) is Some(name) else {
    return None
  }
  guard @validation.json_field(letter, "payload") is Some(payload) else {
    return None
  }
  let idempotency_key = match @validation.json_field(letter, "idempotencyKey") {
    Some(@json.Json::String(key)) => Some(key)
    Some(@json.Json::Null) => None
    _ => return None
  }
  let schedule_id = match @validation.json_field(letter, "scheduleId") {
    Some(@json.Json::String(id)) => Some(id)
    Some(@json.Json::Null) => None
    _ => return None
  }
  let scheduled_at_ms = match @validation.json_field(letter, "scheduledAt") {
    Some(@json.Json::Number(at, ..)) => Some(at.to_int64())
    Some(@json.Json::Null) => None
    _ => return None
  }
  Some({
    attempts: attempts.to_int(),
    dead_at_ms: dead_at.to_int64(),
    error_name,
    id,
    idempotency_key,
    name,
    payload,
    schedule_id,
    scheduled_at_ms,
  })
}

///|
pub async fn JobQueue::pending_count(
  self : JobQueue,
) -> Result[Int32, JobFailure] {
  match self.producer.transport {
    MemoryQueue => Ok(self.entries.val.length())
    _ =>
      match self.producer.hooks.pending_count {
        Some(hook) => Ok(hook()) catch { error => Err(JobSend("\{error}")) }
        None =>
          Err(
            JobSend(
              "the pendingCount producer hook is null; this queue is send-only for pending counts",
            ),
          )
      }
  }
}

///|
/// Drains the memory queue by ticking and advancing virtual time to
/// the next due entry until nothing is pending. A producer queue
/// drains through its declared hook; a null hook is an error, never
/// a silent substitute queue (B-45).
pub async fn JobQueue::drain(
  self : JobQueue,
  now_ms : Int64,
) -> Result[TickReport, JobFailure] {
  match self.producer.transport {
    MemoryQueue => {
      let mut now = now_ms
      let mut total : TickReport = {
        ran: 0,
        succeeded: 0,
        retried: 0,
        dead_lettered: 0,
        dropped: 0,
        fired_schedules: 0,
      }
      for _ in 0..<1000 {
        let report = self.tick(now)
        total = {
          ran: total.ran + report.ran,
          succeeded: total.succeeded + report.succeeded,
          retried: total.retried + report.retried,
          dead_lettered: total.dead_lettered + report.dead_lettered,
          dropped: total.dropped + report.dropped,
          fired_schedules: total.fired_schedules + report.fired_schedules,
        }
        if self.entries.val.is_empty() {
          break
        }
        let mut next = self.entries.val[0].run_at_ms
        for entry in self.entries.val {
          if entry.run_at_ms < next {
            next = entry.run_at_ms
          }
        }
        now = if next > now { next } else { now + 1L }
      }
      Ok(total)
    }
    _ =>
      match self.producer.hooks.drain {
        Some(hook) =>
          try {
            hook(now_ms)
            Ok({
              ran: 0,
              succeeded: 0,
              retried: 0,
              dead_lettered: 0,
              dropped: 0,
              fired_schedules: 0,
            })
          } catch {
            error => Err(JobSend("\{error}"))
          }
        None =>
          Err(
            JobSend(
              "the drain producer hook is null; this queue cannot be drained here",
            ),
          )
      }
  }
}
