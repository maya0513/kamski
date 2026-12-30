///|
/// Mail outbox, password reset/change, and job dedupe contracts
/// (SPEC S-05, S-07, A-15..A-18).
async test "mail outbox lease, outcome, requeue, quarantine" {
  let memory = must_store()
  let outbox : &MailOutboxStore = memory
  let entry = MailEntry::pending(
    id="m1",
    idempotency_key="welcome-1",
    to="ren@example.com",
    subject="Welcome",
    body="hello",
    now_ms=0L,
  )
  let inserted = outbox.insert_if_absent(entry).unwrap()
  assert_eq(inserted.id, "m1")
  // Same idempotency key returns the existing entry.
  let again = outbox
    .insert_if_absent(
      MailEntry::pending(
        id="m2",
        idempotency_key="welcome-1",
        to="ren@example.com",
        subject="Welcome again",
        body="hello again",
        now_ms=0L,
      ),
    )
    .unwrap()
  assert_eq(again.id, "m1")
  let claimed = outbox.claim_due(0L, "worker-a", 60000L, 10).unwrap()
  assert_eq(claimed.length(), 1)
  assert_eq(claimed[0].attempts, 1)
  // Another worker cannot claim or record while the lease holds.
  assert_eq(outbox.claim_due(0L, "worker-b", 60000L, 10).unwrap().length(), 0)
  assert_false(
    outbox
    .record_outcome("m1", "worker-b", MailOutcome::Sent(true), 1000L)
    .unwrap(),
  )
  assert_true(
    outbox
    .record_outcome(
      "m1",
      "worker-a",
      MailOutcome::Failed("smtp down", 30000L),
      1000L,
    )
    .unwrap(),
  )
  assert_eq(
    outbox.claim_due(20000L, "worker-a", 60000L, 10).unwrap().length(),
    0,
  )
  let reclaimed = outbox.claim_due(30000L, "worker-a", 60000L, 10).unwrap()
  assert_eq(reclaimed[0].attempts, 2)
  assert_true(
    outbox
    .record_outcome(
      "m1",
      "worker-a",
      MailOutcome::DeadLetter("budget exhausted"),
      31000L,
    )
    .unwrap(),
  )
  // Dead letter with a body can be requeued under the same key.
  assert_true(outbox.requeue("m1", 40000L).unwrap())
  let requeued = outbox.get("m1").unwrap().unwrap()
  assert_eq(requeued.status, MailStatus::Pending)
  assert_eq(requeued.idempotency_key, "welcome-1")
  assert_eq(requeued.attempts, 0)
  // Quarantine identifies the corrupt row as a dead letter.
  assert_true(
    outbox.quarantine("m1", "corrupt row m1: fix the mail table").unwrap(),
  )
  let quarantined = outbox.get("m1").unwrap().unwrap()
  assert_eq(quarantined.status, MailStatus::DeadLetter)
  assert_true(quarantined.last_error.unwrap().contains("corrupt row m1"))
}

///|
async test "password reset issue and redeem are atomic steps" {
  let memory = must_store()
  let resets : &PasswordResetStore = memory
  let outbox : &MailOutboxStore = memory
  assert_eq(resets.atomicity(), Atomicity::SingleProcess)
  assert_true(
    resets.put_credential({
      user_id: "u1",
      password_hash: Some("old-hash"),
      epoch: 3L,
    })
    is Ok(_),
  )
  let mail = MailEntry::pending(
    id="reset-1",
    idempotency_key="reset-u1-1",
    to="ren@example.com",
    subject="Reset",
    body="link",
    now_ms=0L,
  )
  assert_true(resets.issue("u1", "hash-a", 60000L, 0L, Some(mail)) is Ok(_))
  assert_true(outbox.get("reset-1").unwrap() is Some(_))
  // Reissue invalidates the old token.
  assert_true(resets.issue("u1", "hash-b", 60000L, 1000L, None) is Ok(_))
  assert_eq(resets.redeem("hash-a", "new-hash", 2000L).unwrap(), None)
  assert_eq(resets.redeem("hash-b", "new-hash", 2000L).unwrap(), Some("u1"))
  // Single use, hash written, epoch incremented.
  assert_eq(resets.redeem("hash-b", "other", 3000L).unwrap(), None)
  let credential = resets.get_credential("u1").unwrap().unwrap()
  assert_eq(credential.password_hash, Some("new-hash"))
  assert_eq(credential.epoch, 4L)
  // Expired token redeems to nothing.
  assert_true(resets.issue("u1", "hash-c", 5000L, 4000L, None) is Ok(_))
  assert_eq(resets.redeem("hash-c", "x", 5000L).unwrap(), None)
}

///|
async test "password change expected-hash check and epoch" {
  let memory = must_store()
  let changes : &PasswordChangeStore = memory
  let resets : &PasswordResetStore = memory
  // First change materializes a credential with no prior hash.
  match changes.change("u1", None, "hash-1", 0L).unwrap() {
    ChangeOutcome::Changed(epoch) => assert_eq(epoch, 1L)
    ChangeOutcome::CredentialChanged => abort("expected change to succeed")
  }
  // Stale expected hash: credential changed underneath.
  assert_eq(
    changes.change("u1", None, "hash-2", 0L).unwrap(),
    ChangeOutcome::CredentialChanged,
  )
  assert_eq(
    changes.change("u1", Some("wrong"), "hash-2", 0L).unwrap(),
    ChangeOutcome::CredentialChanged,
  )
  // A pending reset token dies with the change.
  assert_true(resets.issue("u1", "token-hash", 60000L, 0L, None) is Ok(_))
  match changes.change("u1", Some("hash-1"), "hash-2", 1000L).unwrap() {
    ChangeOutcome::Changed(epoch) => assert_eq(epoch, 2L)
    ChangeOutcome::CredentialChanged => abort("expected change to succeed")
  }
  assert_eq(resets.redeem("token-hash", "hash-3", 2000L).unwrap(), None)
}

///|
async test "job dedupe claim sees the winner record" {
  let memory = must_store()
  let dedupe : &JobDedupeStore = memory
  assert_true(
    dedupe.claim("welcome:u1", "claim-1", "fp-a", "job-1", 60000L, 0L).unwrap()
    is JobClaimOutcome::Won,
  )
  match
    dedupe
    .claim("welcome:u1", "claim-2", "fp-b", "job-2", 60000L, 1000L)
    .unwrap() {
    JobClaimOutcome::Existing(record) => {
      assert_eq(record.job_id, "job-1")
      assert_eq(record.fingerprint, "fp-a")
    }
    JobClaimOutcome::Won => abort("duplicate must see the winner")
  }
  assert_false(dedupe.release("welcome:u1", "claim-2").unwrap())
  assert_true(dedupe.release("welcome:u1", "claim-1").unwrap())
  assert_eq(dedupe.get("welcome:u1", 1000L).unwrap(), None)
}

///|
async test "rate limit decisions at the window boundary" {
  let memory = must_store()
  let limits : &RateLimitStore = memory
  let window = 60000L
  let unknown = limits.peek("unknown", 3, window, 0L).unwrap()
  assert_true(unknown.allowed)
  assert_eq(unknown.remaining, 3)
  assert_eq(unknown.retry_after_ms, 0L)
  let first = limits.consume("k", 3, window, 0L).unwrap()
  assert_true(first.allowed)
  assert_eq(first.remaining, 2)
  assert_eq(first.retry_after_ms, 0L)
  let peeked = limits.peek("k", 3, window, 1000L).unwrap()
  assert_eq(peeked.remaining, 2)
  assert_eq(peeked.retry_after_ms, 0L)
  let single = limits.consume("single", 1, window, 0L).unwrap()
  assert_eq(single.remaining, 0)
  let denied = limits.consume("single", 1, window, 1000L).unwrap()
  assert_false(denied.allowed)
  assert_eq(denied.remaining, 0)
  assert_eq(denied.retry_after_ms, 59000L)
  let at_boundary = limits.consume("single", 1, window, 60000L).unwrap()
  assert_true(at_boundary.allowed)
  assert_true(limits.record("mixed", window, 0L) is Ok(_))
  assert_true(limits.record("mixed", window, 50000L) is Ok(_))
  assert_true(limits.record("mixed", window, 1000L) is Ok(_))
  let mixed = limits.peek("mixed", 2, window, 61000L).unwrap()
  assert_true(mixed.allowed)
  assert_eq(mixed.remaining, 1)
}

///|
async test "auth state put replaces and delete removes only its key" {
  let memory = must_store()
  let states : &AuthStateStore = memory
  assert_true(
    states.put("a", @json.Json::string("first"), 60000L, 0L) is Ok(_),
  )
  assert_true(
    states.put("b", @json.Json::string("other"), 60000L, 0L) is Ok(_),
  )
  assert_true(
    states.put("a", @json.Json::string("second"), 60000L, 0L) is Ok(_),
  )
  assert_eq(
    states.take("b", 1000L).unwrap(),
    Some(@json.Json::string("other")),
  )
  assert_true(states.delete("b") is Ok(_))
  assert_eq(
    states.take("a", 1000L).unwrap(),
    Some(@json.Json::string("second")),
  )
  assert_eq(states.take("b", 1000L).unwrap(), None)
  assert_true(
    states.put("c", @json.Json::string("kept"), 60000L, 0L) is Ok(_),
  )
  assert_true(states.delete("missing") is Ok(_))
  assert_eq(
    states.take("c", 1000L).unwrap(),
    Some(@json.Json::string("kept")),
  )
}
