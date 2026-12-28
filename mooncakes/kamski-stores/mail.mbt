///|
/// Mail outbox store contract (SPEC S-07, A-17). Claiming due
/// entries under a lease is one atomic step; only the lease holder
/// may record an outcome. Backoff and attempt budgets are relay
/// policy; the store records transitions. A corrupt row is
/// quarantined as a dead letter with an identifiable error instead
/// of stopping the relay.
#derive(Eq, Debug)
pub(all) enum MailStatus {
  Pending
  Claimed
  Sent
  DeadLetter
  Cancelled
}

///|
#derive(Eq, Debug)
pub(all) struct MailEntry {
  id : String
  idempotency_key : String
  to : String
  subject : String
  body : String?
  status : MailStatus
  attempts : Int32
  next_attempt_at_ms : Int64
  lease_owner : String?
  lease_expires_at_ms : Int64?
  last_error : String?
  created_at_ms : Int64
}

///|
pub fn MailEntry::pending(
  id~ : String,
  idempotency_key~ : String,
  to~ : String,
  subject~ : String,
  body~ : String,
  now_ms~ : Int64,
) -> MailEntry {
  {
    id,
    idempotency_key,
    to,
    subject,
    body: Some(body),
    status: Pending,
    attempts: 0,
    next_attempt_at_ms: now_ms,
    lease_owner: None,
    lease_expires_at_ms: None,
    last_error: None,
    created_at_ms: now_ms,
  }
}

///|
pub(all) enum MailOutcome {
  Sent(Bool)
  Failed(String, Int64)
  DeadLetter(String)
  Cancelled
}

///|
pub(open) trait MailOutboxStore {
  fn scope(Self) -> Scope
  async fn insert_if_absent(Self, MailEntry) -> Result[MailEntry, StoreError]
  async fn claim_due(Self, Int64, String, Int64, Int32) -> Result[
    Array[MailEntry],
    StoreError,
  ]
  async fn record_outcome(Self, String, String, MailOutcome, Int64) -> Result[
    Bool,
    StoreError,
  ]
  async fn get(Self, String) -> Result[MailEntry?, StoreError]
  async fn requeue(Self, String, Int64) -> Result[Bool, StoreError]
  async fn quarantine(Self, String, String) -> Result[Bool, StoreError]
  async fn clear_body(Self, String) -> Result[Bool, StoreError]
}
