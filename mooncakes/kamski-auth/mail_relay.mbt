/// Mail outbox relay (A-17). Due entries are claimed under a lease
/// and handed to the sender with their idempotency key, so delivery
/// is at-least-once and a duplicate send carries the same key. A
/// corrupt row is quarantined and named after the rest of the
/// claim has been delivered; one poison row does not stop the
/// relay.

///|
#derive(Eq, Debug)
pub(all) enum BodyRetention {
  ClearOnTerminal
  ClearOnSent
  RetainBody
}

///|
pub(all) struct MailRelayPolicy {
  backoff_base_ms : Int64
  backoff_max_ms : Int64
  lease_ms : Int64
  max_attempts : Int32
  body_retention : BodyRetention
  batch_limit : Int32
}

///|
pub fn mail_relay_policy(
  backoff_base_ms~ : Int64 = 60000L,
  backoff_max_ms~ : Int64 = 3600000L,
  lease_ms~ : Int64 = 300000L,
  max_attempts~ : Int32 = 5,
  body_retention~ : BodyRetention = ClearOnTerminal,
  batch_limit~ : Int32 = 50,
) -> Result[MailRelayPolicy, @validation.DeclarationError] {
  let location = "mail relay policy"
  if backoff_base_ms <= 0L || backoff_max_ms < backoff_base_ms {
    return Err(
      decl_error(
        "invalid_mail_policy",
        location,
        "backoff base \{backoff_base_ms} ms and cap \{backoff_max_ms} ms do not form a positive range",
        "declare 0 < backoffBaseMs <= backoffMaxMs",
      ),
    )
  }
  if lease_ms <= 0L {
    return Err(
      decl_error(
        "invalid_mail_policy",
        location,
        "lease \{lease_ms} ms is not positive",
        "declare a positive lease",
      ),
    )
  }
  if max_attempts < 1 || batch_limit < 1 {
    return Err(
      decl_error(
        "invalid_mail_policy",
        location,
        "maxAttempts \{max_attempts} and batch limit \{batch_limit} must be positive",
        "declare positive attempt and batch budgets",
      ),
    )
  }
  Ok({
    backoff_base_ms,
    backoff_max_ms,
    lease_ms,
    max_attempts,
    body_retention,
    batch_limit,
  })
}

///|
pub(all) struct MailToSend {
  id : String
  idempotency_key : String
  to : String
  subject : String
  body : String
}

///|
pub(all) struct RelayReport {
  sent : Int32
  failed : Int32
  dead_lettered : Int32
  cancelled : Int32
  quarantined : Array[String]
}

///|
pub struct MailRelay {
  store : &@stores.MailOutboxStore
  policy : MailRelayPolicy
  owner : String
  send : async (MailToSend) -> Result[Unit, String]
  should_send : (async (@stores.MailEntry) -> Result[Bool, String])?
  table_name : String
}

///|
pub fn mail_relay(
  store~ : &@stores.MailOutboxStore,
  policy~ : MailRelayPolicy,
  send~ : async (MailToSend) -> Result[Unit, String],
  owner~ : String = "mail-relay",
  should_send~ : (async (@stores.MailEntry) -> Result[Bool, String])? = None,
  table_name~ : String = "mail_outbox",
) -> Result[MailRelay, @validation.DeclarationError] {
  if owner.is_empty() || table_name.is_empty() {
    return Err(
      decl_error(
        "invalid_mail_policy", "mail relay", "lease owner and table name must be named",
        "declare a non-empty owner and the outbox table name",
      ),
    )
  }
  Ok({ store, policy, owner, send, should_send, table_name, })
}

///|
/// Enqueues through insert-if-absent: the same idempotency key
/// returns the existing entry instead of a second send (A-17).
pub async fn MailRelay::enqueue(
  self : MailRelay,
  entry : @stores.MailEntry,
) -> Result[@stores.MailEntry, @stores.StoreError] {
  self.store.insert_if_absent(entry)
}

///|
fn corrupt_reason(entry : @stores.MailEntry) -> String? {
  if entry.id.is_empty() {
    Some("empty id")
  } else if entry.idempotency_key.is_empty() {
    Some("empty idempotency key")
  } else if entry.to.is_empty() || !entry.to.contains("@") {
    Some("recipient is not an email address")
  } else if entry.subject.is_empty() {
    Some("empty subject")
  } else if entry.body is None {
    Some("body is missing before delivery")
  } else if entry.attempts < 0 {
    Some("negative attempt count")
  } else {
    None
  }
}

///|
fn backoff_ms(policy : MailRelayPolicy, attempts : Int32) -> Int64 {
  let mut delay = policy.backoff_base_ms
  let mut doublings = attempts - 1
  while doublings > 0 && delay < policy.backoff_max_ms {
    delay = delay * 2L
    doublings -= 1
  }
  if delay > policy.backoff_max_ms {
    policy.backoff_max_ms
  } else {
    delay
  }
}

///|
/// A relay pass that delivered what it could and then failed:
/// the report of what happened plus the identifying message.
pub(all) struct RelayFailure {
  report : RelayReport
  message : String
}

///|
/// One relay pass. The report counts what happened; a quarantined
/// corrupt row makes the pass fail after the remaining entries are
/// delivered, naming the row to fix (A-17). The failure is a
/// Result carrying the report, not a bare throw that would lose
/// the counts of what was delivered.
pub async fn MailRelay::run_once(
  self : MailRelay,
  now_ms : Int64,
) -> Result[RelayReport, RelayFailure] {
  let empty : RelayReport = {
    sent: 0,
    failed: 0,
    dead_lettered: 0,
    cancelled: 0,
    quarantined: [],
  }
  let claimed = match
    self.store.claim_due(
      now_ms,
      self.owner,
      self.policy.lease_ms,
      self.policy.batch_limit,
    ) {
    Err(error) => return Err({ report: empty, message: error.message(), })
    Ok(entries) => entries
  }
  let mut sent = 0
  let mut failed = 0
  let mut dead_lettered = 0
  let mut cancelled = 0
  let quarantined : Array[String] = []
  let mut first_corrupt : String? = None
  for entry in claimed {
    match corrupt_reason(entry) {
      Some(reason) => {
        let identified = "corrupt mail row id=\{entry.id} key=\{entry.idempotency_key}: \{reason}; fix the row in table \{self.table_name}"
        ignore(self.store.quarantine(entry.id, identified))
        quarantined.push(entry.id)
        if first_corrupt is None {
          first_corrupt = Some(identified)
        }
        continue
      }
      None => ()
    }
    let gate_result = match self.should_send {
      Some(check) => check(entry) catch { error => Err("\{error}") }
      None => Ok(true)
    }
    match gate_result {
      Ok(false) => {
        ignore(
          self.store.record_outcome(
            entry.id,
            self.owner,
            @stores.MailOutcome::Cancelled,
            now_ms,
          ),
        )
        if self.policy.body_retention == ClearOnTerminal {
          ignore(self.store.clear_body(entry.id))
        }
        cancelled += 1
        continue
      }
      _ => ()
    }
    let send_result = match gate_result {
      Err(message) => Err(message)
      Ok(_) =>
        (self.send)({
          id: entry.id,
          idempotency_key: entry.idempotency_key,
          to: entry.to,
          subject: entry.subject,
          body: entry.body.unwrap_or(""),
        }) catch {
          error => Err("\{error}")
        }
    }
    match send_result {
      Ok(_) => {
        let clear = self.policy.body_retention != RetainBody
        ignore(
          self.store.record_outcome(
            entry.id,
            self.owner,
            @stores.MailOutcome::Sent(clear),
            now_ms,
          ),
        )
        sent += 1
      }
      Err(message) =>
        if entry.attempts >= self.policy.max_attempts {
          ignore(
            self.store.record_outcome(
              entry.id,
              self.owner,
              @stores.MailOutcome::DeadLetter(message),
              now_ms,
            ),
          )
          if self.policy.body_retention == ClearOnTerminal {
            ignore(self.store.clear_body(entry.id))
          }
          dead_lettered += 1
        } else {
          ignore(
            self.store.record_outcome(
              entry.id,
              self.owner,
              @stores.MailOutcome::Failed(
                message,
                now_ms + backoff_ms(self.policy, entry.attempts),
              ),
              now_ms,
            ),
          )
          failed += 1
        }
    }
  }
  let report : RelayReport = {
    sent,
    failed,
    dead_lettered,
    cancelled,
    quarantined,
  }
  match first_corrupt {
    Some(identified) => Err({ report, message: identified, })
    None => Ok(report)
  }
}

///|
/// Requeues a dead letter whose body was retained, under the same
/// idempotency key (A-17). False means the body is gone or the
/// entry is not a dead letter.
pub async fn MailRelay::requeue(
  self : MailRelay,
  id : String,
  now_ms : Int64,
) -> Result[Bool, @stores.StoreError] {
  self.store.requeue(id, now_ms)
}
