/// Mail relay vectors AV-25 and AV-26.

///|
fn mail_entry(id : String, key : String, now_ms : Int64) -> @stores.MailEntry {
  @stores.MailEntry::pending(
    id~,
    idempotency_key=key,
    to="ren@example.com",
    subject="Hello",
    body="Body text",
    now_ms~,
  )
}

///|
async test "AV-25 relay sends with key, clears body, backs off, dead-letters" {
  let store = must(@stores.MemoryStore::new())
  let mail : &@stores.MailOutboxStore = store
  let sent_keys : Ref[Array[String]] = { val: [], }
  let relay = must(
    mail_relay(
      store=mail,
      policy=must(
        mail_relay_policy(
          backoff_base_ms=1000L,
          backoff_max_ms=4000L,
          max_attempts=3,
        ),
      ),
      send=fn(message) {
        sent_keys.val.push(message.idempotency_key)
        Ok(())
      },
    ),
  )
  ignore(relay.enqueue(mail_entry("m1", "key-1", 0L)))
  // Same key enqueues once.
  let again = relay.enqueue(mail_entry("m1-copy", "key-1", 0L)).unwrap()
  assert_eq(again.id, "m1")
  let report = relay.run_once(0L).unwrap()
  assert_eq(report.sent, 1)
  assert_eq(sent_keys.val, ["key-1"])
  let delivered = mail.get("m1").unwrap().unwrap()
  assert_eq(delivered.status, @stores.MailStatus::Sent)
  assert_true(delivered.body is None)

  // Failure backs off by doubling, capped, then dead-letters.
  let failing = must(
    mail_relay(
      store=mail,
      policy=must(
        mail_relay_policy(
          backoff_base_ms=1000L,
          backoff_max_ms=1500L,
          max_attempts=3,
          body_retention=RetainBody,
        ),
      ),
      send=fn(_) { Err("smtp down") },
    ),
  )
  ignore(failing.enqueue(mail_entry("m2", "key-2", 0L)))
  let first = failing.run_once(0L).unwrap()
  assert_eq(first.failed, 1)
  assert_eq(mail.get("m2").unwrap().unwrap().next_attempt_at_ms, 1000L)
  let second = failing.run_once(1000L).unwrap()
  assert_eq(second.failed, 1)
  // 2000 would double past the 1500 cap.
  assert_eq(mail.get("m2").unwrap().unwrap().next_attempt_at_ms, 2500L)
  let third = failing.run_once(2500L).unwrap()
  assert_eq(third.dead_lettered, 1)
  let dead = mail.get("m2").unwrap().unwrap()
  assert_eq(dead.status, @stores.MailStatus::DeadLetter)
  assert_true(dead.body is Some(_))
  // A retained dead letter requeues under the same key.
  assert_true(failing.requeue("m2", 3000L).unwrap())
  assert_eq(mail.get("m2").unwrap().unwrap().idempotency_key, "key-2")

  // Guard cancels without sending; guard failure counts as failure.
  let guarded = must(
    mail_relay(
      store=mail,
      policy=must(mail_relay_policy()),
      send=fn(_) { abort("guarded mail was sent") },
      should_send=Some(fn(entry) {
        if entry.id == "m3" {
          Ok(false)
        } else {
          Err("guard unavailable")
        }
      }),
    ),
  )
  ignore(guarded.enqueue(mail_entry("m3", "key-3", 0L)))
  let cancelled = guarded.run_once(10000L).unwrap()
  assert_eq(cancelled.cancelled, 1)
  assert_eq(
    mail.get("m3").unwrap().unwrap().status,
    @stores.MailStatus::Cancelled,
  )
}

///|
async test "AV-26 a corrupt row is quarantined and the relay proceeds" {
  let store = must(@stores.MemoryStore::new())
  let mail : &@stores.MailOutboxStore = store
  let sent : Ref[Array[String]] = { val: [], }
  let relay = must(
    mail_relay(
      store=mail,
      policy=must(mail_relay_policy()),
      send=fn(message) {
        sent.val.push(message.id)
        Ok(())
      },
      table_name="mail_outbox",
    ),
  )
  let corrupt = { ..mail_entry("bad-1", "key-bad", 0L), to: "not-an-email", }
  ignore(mail.insert_if_absent(corrupt))
  ignore(relay.enqueue(mail_entry("good-1", "key-good", 0L)))
  let raised = match relay.run_once(0L) {
    Ok(_) => ""
    Err(failure) => failure.message
  }
  // The good entry was delivered before the identifying error.
  assert_eq(sent.val, ["good-1"])
  assert_true(raised.contains("bad-1"))
  assert_true(raised.contains("key-bad"))
  assert_true(raised.contains("mail_outbox"))
  let quarantined = mail.get("bad-1").unwrap().unwrap()
  assert_eq(quarantined.status, @stores.MailStatus::DeadLetter)
  assert_true(quarantined.last_error is Some(_))
  // The next pass proceeds without the poison row.
  ignore(relay.enqueue(mail_entry("good-2", "key-good-2", 1000L)))
  let report = relay.run_once(1000L).unwrap()
  assert_eq(report.sent, 1)
}
