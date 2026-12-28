///|
/// Memory mail outbox implementation (SPEC S-07, A-17).
fn check_mail_entry(entry : MailEntry) -> StoreError? {
  if check_non_empty("id", entry.id) is Some(e) {
    return Some(e)
  }
  if check_non_empty("idempotency_key", entry.idempotency_key) is Some(e) {
    return Some(e)
  }
  check_non_empty("to", entry.to)
}

///|
fn insert_mail(
  state : MemoryState,
  capacity : Int32,
  entry : MailEntry,
) -> Result[MailEntry, StoreError] {
  if check_mail_entry(entry) is Some(e) {
    return Err(e)
  }
  for existing in state.mail {
    if existing.idempotency_key == entry.idempotency_key {
      return Ok(existing)
    }
  }
  if find_index(state.mail, fn(e) { e.id == entry.id }) is Some(_) {
    return Err(
      invalid(
        "id",
        "a mail entry with id \{entry.id} already exists under another key",
        "give each mail entry a distinct id",
      ),
    )
  }
  state.mail.push(entry)
  evict_oldest(state.mail, capacity)
  Ok(entry)
}

///|
pub impl MailOutboxStore for MemoryStore with fn scope(_self) {
  Process
}

///|
pub impl MailOutboxStore for MemoryStore with fn insert_if_absent(self, entry) {
  insert_mail(self.state.val, self.max_entries, entry)
}

///|
pub impl MailOutboxStore for MemoryStore with fn claim_due(
  self,
  now_ms,
  lease_owner,
  lease_ms,
  limit,
) {
  if check_non_empty("lease_owner", lease_owner) is Some(e) {
    return Err(e)
  }
  if check_positive_ms("lease_ms", lease_ms) is Some(e) {
    return Err(e)
  }
  if limit <= 0 {
    return Err(
      invalid(
        "limit",
        "limit must be positive, got \{limit}",
        "claim at least one entry",
      ),
    )
  }
  let mail = self.state.val.mail
  let due : Array[Int32] = []
  for i, entry in mail {
    let lease_expired = match entry.lease_expires_at_ms {
      Some(expires) => now_ms >= expires
      None => true
    }
    let claimable = (
        entry.status == Pending || (entry.status == Claimed && lease_expired)
      ) &&
      entry.next_attempt_at_ms <= now_ms
    if claimable {
      due.push(i)
    }
  }
  due.sort_by(fn(a, b) {
    let by_due = mail[a].next_attempt_at_ms - mail[b].next_attempt_at_ms
    if by_due != 0L {
      if by_due < 0L {
        -1
      } else {
        1
      }
    } else {
      a - b
    }
  })
  let claimed : Array[MailEntry] = []
  for i in due {
    if claimed.length() >= limit {
      break
    }
    let entry = mail[i]
    let updated = {
      ..entry,
      status: Claimed,
      attempts: entry.attempts + 1,
      lease_owner: Some(lease_owner),
      lease_expires_at_ms: Some(now_ms + lease_ms),
    }
    mail[i] = updated
    claimed.push(updated)
  }
  Ok(claimed)
}

///|
pub impl MailOutboxStore for MemoryStore with fn record_outcome(
  self,
  id,
  lease_owner,
  outcome,
  now_ms,
) {
  if check_non_empty("id", id) is Some(e) {
    return Err(e)
  }
  let mail = self.state.val.mail
  match find_index(mail, fn(e) { e.id == id }) {
    None => Ok(false)
    Some(i) => {
      let entry = mail[i]
      let holds_lease = entry.status == Claimed &&
        entry.lease_owner == Some(lease_owner) &&
        (match entry.lease_expires_at_ms {
          Some(expires) => now_ms < expires
          None => false
        })
      if !holds_lease {
        return Ok(false)
      }
      let cleared = { ..entry, lease_owner: None, lease_expires_at_ms: None, }
      mail[i] = match outcome {
        Sent(clear_body) =>
          {
            ..cleared,
            status: MailStatus::Sent,
            body: if clear_body {
              None
            } else {
              entry.body
            },
            last_error: None,
          }
        Failed(error, next_attempt_at_ms) =>
          {
            ..cleared,
            status: Pending,
            next_attempt_at_ms,
            last_error: Some(error),
          }
        DeadLetter(error) =>
          {
            ..cleared,
            status: MailStatus::DeadLetter,
            last_error: Some(error),
          }
        Cancelled => { ..cleared, status: MailStatus::Cancelled, }
      }
      Ok(true)
    }
  }
}

///|
pub impl MailOutboxStore for MemoryStore with fn get(self, id) {
  if check_non_empty("id", id) is Some(e) {
    return Err(e)
  }
  match find_index(self.state.val.mail, fn(e) { e.id == id }) {
    None => Ok(None)
    Some(i) => Ok(Some(self.state.val.mail[i]))
  }
}

///|
pub impl MailOutboxStore for MemoryStore with fn requeue(self, id, now_ms) {
  if check_non_empty("id", id) is Some(e) {
    return Err(e)
  }
  let mail = self.state.val.mail
  match find_index(mail, fn(e) { e.id == id }) {
    Some(i) if mail[i].status == DeadLetter && mail[i].body is Some(_) => {
      mail[i] = {
        ..mail[i],
        status: Pending,
        attempts: 0,
        next_attempt_at_ms: now_ms,
        lease_owner: None,
        lease_expires_at_ms: None,
        last_error: None,
      }
      Ok(true)
    }
    _ => Ok(false)
  }
}

///|
pub impl MailOutboxStore for MemoryStore with fn quarantine(self, id, error) {
  if check_non_empty("id", id) is Some(e) {
    return Err(e)
  }
  let mail = self.state.val.mail
  match find_index(mail, fn(e) { e.id == id }) {
    None => Ok(false)
    Some(i) => {
      mail[i] = {
        ..mail[i],
        status: DeadLetter,
        lease_owner: None,
        lease_expires_at_ms: None,
        last_error: Some(error),
      }
      Ok(true)
    }
  }
}

///|
pub impl MailOutboxStore for MemoryStore with fn clear_body(self, id) {
  if check_non_empty("id", id) is Some(e) {
    return Err(e)
  }
  let mail = self.state.val.mail
  match find_index(mail, fn(e) { e.id == id }) {
    None => Ok(false)
    Some(i) => {
      mail[i] = { ..mail[i], body: None, }
      Ok(true)
    }
  }
}
