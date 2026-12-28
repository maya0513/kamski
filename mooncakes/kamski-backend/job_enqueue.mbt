/// Enqueue and tick execution for the job model (B-39..B-42).

///|
pub async fn JobQueue::enqueue(
  self : JobQueue,
  name : String,
  payload : @json.Json,
  idempotency_key~ : String? = None,
  delay_ms~ : Int64 = 0L,
  now_ms~ : Int64,
) -> Result[EnqueueResult, JobFailure] {
  self.enqueue_internal(
    name,
    payload,
    idempotency_key,
    delay_ms,
    now_ms,
    None,
    None,
  )
}

///|
async fn JobQueue::enqueue_internal(
  self : JobQueue,
  name : String,
  payload : @json.Json,
  idempotency_key : String?,
  delay_ms : Int64,
  now_ms : Int64,
  schedule_id : String?,
  scheduled_at_ms : Int64?,
) -> Result[EnqueueResult, JobFailure] {
  let job = match self.job(name) {
    Some(job) => job
    None =>
      return Err(
        JobDeclaration(
          decl_error(
            "unknown_job",
            "job queue",
            "job \{name} is not declared",
            "declare the job before enqueueing it",
          ),
        ),
      )
  }
  match (job.idempotency, idempotency_key) {
    (Some(_), None) =>
      return Err(
        JobDeclaration(
          decl_error(
            "idempotency_key_required",
            "job \{name}",
            "the job declares idempotency but no idempotencyKey was supplied",
            "supply an idempotency key for this job",
          ),
        ),
      )
    (None, Some(_)) if schedule_id is None =>
      return Err(
        JobDeclaration(
          decl_error(
            "idempotency_key_not_declared",
            "job \{name}",
            "an idempotencyKey was supplied to a job that does not declare idempotency",
            "declare idempotency on the job or drop the key",
          ),
        ),
      )
    _ => ()
  }
  let validated = match validate_job_payload(job, payload) {
    Ok(validated) => validated
    Err(error) => return Err(JobDeclaration(error))
  }
  let effective_delay = match self.producer.effective_delay_ms(delay_ms) {
    Ok(delay) => delay
    Err(error) => return Err(JobDeclaration(error))
  }
  let id = self.next_id()
  let mut dedupe_key : String? = None
  let mut dedupe_claim_id : String? = None
  match (job.idempotency, idempotency_key) {
    (Some(declared), Some(key)) => {
      let material = match declared.scope {
        JobScope => name + "\n" + key
        QueueScope => key
      }
      let store_key = sha256_hex(@utf8.encode(material))
      let fingerprint = sha256_hex(@utf8.encode(canonical_json(validated)))
      // The store contract holds one expiry; pending and completed
      // retention share it, and a dead letter releases early (B-42).
      let ttl = declared.pending_ms + declared.completed_ms
      match self.dedupe_claim(store_key, fingerprint, id, ttl, now_ms) {
        Err(failure) => return Err(failure)
        Ok((@stores.JobClaimOutcome::Won, claim_id)) => {
          dedupe_key = Some(store_key)
          dedupe_claim_id = Some(claim_id)
        }
        Ok((@stores.JobClaimOutcome::Existing(record), _)) => {
          if record.fingerprint != fingerprint &&
            declared.on_mismatch == RejectMismatch {
            return Err(
              JobDeclaration(
                decl_error(
                  "idempotency_key_reused",
                  "job \{name}",
                  "the idempotency key was already used with a different payload",
                  "use a new key for a different payload",
                ),
              ),
            )
          }
          return Ok(DuplicateEnqueue(record.job_id))
        }
      }
    }
    _ => ()
  }
  match self.producer.transport {
    MemoryQueue => {
      self.entries.val.push({
        id,
        name,
        payload: validated,
        attempts: 0,
        run_at_ms: now_ms + effective_delay,
        idempotency_key,
        dedupe_key,
        dedupe_claim_id,
        schedule_id,
        scheduled_at_ms,
      })
      Ok(Enqueued(id, effective_delay))
    }
    _ => {
      let envelope : JobEnvelope = {
        id,
        name,
        payload: validated,
        idempotency_key,
        schedule_id,
        scheduled_at_ms,
        delay_ms: effective_delay,
      }
      let sent = try {
        match self.producer.send {
          Some(send) => send(envelope)
          None => Err("producer declares no send function")
        }
      } catch {
        error => Err("\{error}")
      }
      match sent {
        Ok(_) => Ok(Enqueued(id, effective_delay))
        Err(message) => {
          match (dedupe_key, dedupe_claim_id) {
            (Some(key), Some(claim_id)) => self.dedupe_release(key, claim_id)
            _ => ()
          }
          Err(JobSend(message))
        }
      }
    }
  }
}

///|
/// Restores a pending entry from transport persistence. The payload
/// is not validated here; tick validates before the handler runs,
/// so a corrupt stored payload dead-letters deterministically
/// instead of retrying (B-39).
pub fn JobQueue::restore_pending(
  self : JobQueue,
  id~ : String,
  name~ : String,
  payload~ : @json.Json,
  attempts~ : Int32 = 0,
  run_at_ms~ : Int64,
  idempotency_key~ : String? = None,
  schedule_id~ : String? = None,
  scheduled_at_ms~ : Int64? = None,
) -> Result[Unit, JobFailure] {
  match self.job(name) {
    None =>
      Err(
        JobDeclaration(
          decl_error(
            "unknown_job",
            "job queue",
            "job \{name} is not declared",
            "declare the job before restoring its entries",
          ),
        ),
      )
    Some(_) => {
      self.entries.val.push({
        id,
        name,
        payload: @validation.clone_json(payload),
        attempts,
        run_at_ms,
        idempotency_key,
        dedupe_key: None,
        dedupe_claim_id: None,
        schedule_id,
        scheduled_at_ms,
      })
      Ok(())
    }
  }
}

///|
pub async fn JobQueue::tick(self : JobQueue, now_ms : Int64) -> TickReport {
  let mut ran = 0
  let mut succeeded = 0
  let mut retried = 0
  let mut dead_lettered = 0
  let mut dropped = 0
  let mut fired_schedules = 0
  // Prune retained dead letters (memory transport, B-41).
  if self.producer.transport is MemoryQueue {
    let cutoff = now_ms - self.producer.dead_letter_retain_ms
    self.dead.val = self.dead.val.filter(fn(letter) {
      letter.dead_at_ms > cutoff
    })
  }
  // Schedule occurrences due since the last tick (B-44).
  let previous_tick = self.last_tick_ms.val
  for schedule in self.schedules {
    let occurrences = match previous_tick {
      None =>
        match schedule.catch_up {
          LatestCatchUp =>
            match schedule.cron.prev_at_or_before(now_ms) {
              Some(at) => [at]
              None => []
            }
          SkipCatchUp => []
        }
      Some(previous) => {
        let found : Array[Int64] = []
        let mut cursor = previous
        while found.length() < 1000 {
          let next = schedule.cron.next_after(cursor)
          if next > now_ms {
            break
          }
          found.push(next)
          cursor = next
        }
        found
      }
    }
    for scheduled_at in occurrences {
      match self.fire_occurrence(schedule, scheduled_at, now_ms) {
        Ok(Fired(_)) => fired_schedules += 1
        Ok(DroppedOverlap) => dropped += 1
        Ok(DuplicateFire) => ()
        Err(failure) =>
          self.report("schedule_failed", failure.message(), now_ms)
      }
    }
  }
  self.last_tick_ms.val = Some(now_ms)
  // Due entries, including retries that come due inside this tick.
  let mut steps = 0
  while steps < 10000 {
    steps += 1
    let due = find_in(self.entries.val, fn(entry) { entry.run_at_ms <= now_ms })
    let entry = match due {
      Some(entry) => entry
      None => break
    }
    self.entries.val = self.entries.val.filter(fn(other) {
      other.id != entry.id
    })
    ran += 1
    match self.run_entry(entry, now_ms) {
      EntrySucceeded => succeeded += 1
      EntryRetried => retried += 1
      EntryDeadLettered => dead_lettered += 1
    }
  }
  { ran, succeeded, retried, dead_lettered, dropped, fired_schedules, }
}

///|
priv enum EntryOutcome {
  EntrySucceeded
  EntryRetried
  EntryDeadLettered
}

///|
async fn JobQueue::run_entry(
  self : JobQueue,
  entry : JobEntry,
  now_ms : Int64,
) -> EntryOutcome {
  let job = match self.job(entry.name) {
    Some(job) => job
    None => {
      self.dead_letter(entry, "UnknownJob", now_ms)
      return EntryDeadLettered
    }
  }
  // Runtime payload validation failure is deterministic: dead
  // letter, onError, no retry (B-39).
  let validated = match validate_job_payload(job, entry.payload) {
    Ok(validated) => validated
    Err(error) => {
      self.report("job_payload_invalid", error.message(), now_ms)
      self.dead_letter(entry, "PayloadValidationFailed", now_ms)
      return EntryDeadLettered
    }
  }
  if entry.attempts >= job.max_attempts {
    // Redelivery past the attempt budget: the handler does not run
    // again (B-41).
    self.dead_letter(entry, "MaxAttemptsExceeded", now_ms)
    return EntryDeadLettered
  }
  entry.attempts += 1
  let context : JobContext = {
    id: entry.id,
    name: entry.name,
    payload: validated,
    attempts: entry.attempts,
    idempotency_key: entry.idempotency_key,
    schedule_id: entry.schedule_id,
    scheduled_at_ms: entry.scheduled_at_ms,
    now_ms,
  }
  let outcome = try {
    (job.handler)(context)
    Ok(())
  } catch {
    error => Err(error)
  }
  match outcome {
    Ok(_) => EntrySucceeded
    Err(error) =>
      if entry.attempts >= job.max_attempts {
        self.dead_letter(entry, "\{error}", now_ms)
        EntryDeadLettered
      } else {
        let shift = entry.attempts - 1
        let factor = if shift >= 30 { 1073741824L } else { 1L << shift }
        entry.run_at_ms = now_ms + job.retry_delay_ms * factor
        self.entries.val.push(entry)
        EntryRetried
      }
  }
}

///|
async fn JobQueue::dead_letter(
  self : JobQueue,
  entry : JobEntry,
  error_name : String,
  now_ms : Int64,
) -> Unit {
  self.dead.val.push({
    attempts: entry.attempts,
    dead_at_ms: now_ms,
    error_name,
    id: entry.id,
    idempotency_key: entry.idempotency_key,
    name: entry.name,
    payload: @validation.clone_json(entry.payload),
    schedule_id: entry.schedule_id,
    scheduled_at_ms: entry.scheduled_at_ms,
  })
  // A dead letter releases its dedupe claim immediately (B-42).
  match (entry.dedupe_key, entry.dedupe_claim_id) {
    (Some(key), Some(claim_id)) => self.dedupe_release(key, claim_id)
    _ => ()
  }
}
