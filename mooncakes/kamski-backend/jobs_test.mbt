///|
/// Conformance vectors BV-42..BV-51: cron, jobs, schedules.
fn must_cron(source : String) -> CronExpr {
  must(parse_cron(source, time_zone="UTC"))
}

///|
fn epoch_ms(
  year : Int32,
  month : Int32,
  day : Int32,
  hour : Int32,
  minute : Int32,
) -> Int64 {
  // Days from civil, mirrored from the implementation's calendar.
  let y = if month <= 2 { year - 1 } else { year }
  let era = (if y >= 0 { y } else { y - 399 }) / 400
  let yoe = y - era * 400
  let mp = (month + 9) % 12
  let doy = (153 * mp + 2) / 5 + day - 1
  let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
  let days = era * 146097 + doe - 719468
  (days.to_int64() * 1440L + (hour * 60 + minute).to_int64()) * 60000L
}

///|
test "BV-42 cron next firing in UTC" {
  let hourly = must_cron("0 * * * *")
  let start = epoch_ms(2026, 12, 28, 10, 30)
  assert_eq(hourly.next_after(start), epoch_ms(2026, 12, 28, 11, 0))
  let weekdays = must_cron("*/15 9-17 * * 1-5")
  // 2026-12-28 is a Monday.
  assert_eq(
    weekdays.next_after(epoch_ms(2026, 12, 28, 9, 7)),
    epoch_ms(2026, 12, 28, 9, 15),
  )
  // Friday evening rolls to Monday morning.
  assert_eq(
    weekdays.next_after(epoch_ms(2027, 1, 1, 17, 45)),
    epoch_ms(2027, 1, 4, 9, 0),
  )
  let leap = must_cron("0 0 29 2 *")
  assert_eq(
    leap.next_after(epoch_ms(2027, 3, 1, 0, 0)),
    epoch_ms(2028, 2, 29, 0, 0),
  )
}

///|
test "BV-43 cron declaration errors" {
  for
    source in [
      "0 0 * * MON", "@daily", "0 0 0 * * *", "61 * * * *", "0 0 * * 8", "0 0 L * *",
    ] {
    assert_true(parse_cron(source, time_zone="UTC") is Err(_))
  }
  match parse_cron("2/5 * * * *", time_zone="UTC") {
    Err(error) => assert_true(error.fix.contains("2-59/5"))
    Ok(_) => fail("expected step error")
  }
  assert_true(parse_cron("0 * * * *", time_zone="Asia/Tokyo") is Err(_))
}

///|
test "BV-44 restricted day fields fire on either match, once" {
  // 2027-01-01 is a Friday; dom=1 and dow=5 both match.
  let expr = must_cron("0 0 1 * 5")
  assert_true(expr.matches(epoch_ms(2027, 1, 1, 0, 0)))
  // Friday the 8th matches by day of week.
  assert_true(expr.matches(epoch_ms(2027, 1, 8, 0, 0)))
  // February 1st 2027 is a Monday, matches by day of month.
  assert_true(expr.matches(epoch_ms(2027, 2, 1, 0, 0)))
  assert_true(!expr.matches(epoch_ms(2027, 1, 2, 0, 0)))
  assert_eq(expr.trigger_expressions().length(), 2)
  assert_eq(must_cron("0 0 * * *").trigger_expressions().length(), 1)
}

///|
fn memory_producer() -> ProducerDecl {
  must(
    producer_decl(
      transport=MemoryQueue,
      hooks=producer_hooks(
        dead_letters=None,
        drain=None,
        enqueue_occurrence=None,
        pending_count=None,
      ),
    ),
  )
}

///|
async test "BV-45 job payload shape and size rejection" {
  let declared = must(
    job_decl(name="send", payload_schema=s_obj([("to", s_str())]), handler=fn(
      _,
    ) {
      ()
    }),
  )
  let queue = must(JobQueue::new([declared], producer=memory_producer()))
  let invalid = queue.enqueue("send", obj([("to", num(1.0))]), now_ms=0L)
  assert_true(invalid is Err(_))
  let oversized = queue.enqueue(
    "send",
    obj([("to", str(String::from_array(Array::makei(131073, fn(_) { 'a' }))))]),
    now_ms=0L,
  )
  assert_true(oversized is Err(_))
  let unknown = queue.enqueue("nope", obj([]), now_ms=0L)
  assert_true(unknown is Err(_))
  let ok = queue.enqueue("send", obj([("to", str("ren"))]), now_ms=0L)
  assert_true(ok is Ok(_))
}

///|
async test "BV-46 runtime payload failure dead-letters without retry" {
  let reports : Array[ErrorReport] = []
  let runs : Ref[Int32] = { val: 0, }
  let declared = must(
    job_decl(
      name="send",
      payload_schema=s_obj([("to", s_str())]),
      handler=_ => runs.val += 1,
      max_attempts=3,
    ),
  )
  let queue = must(
    JobQueue::new(
      [declared],
      producer=memory_producer(),
      on_error=Some(fn(report) { reports.push(report) }),
    ),
  )
  ignore(
    queue.restore_pending(
      id="restored-1",
      name="send",
      payload=obj([("to", num(1.0))]),
      run_at_ms=0L,
    ),
  )
  let report = queue.tick(1000L)
  assert_eq(report.dead_lettered, 1)
  assert_eq(runs.val, 0)
  assert_eq(reports.length(), 1)
  let letters = queue.dead_letters()
  match letters {
    Ok(letters) => {
      assert_eq(letters.length(), 1)
      assert_eq(letters[0].error_name, "PayloadValidationFailed")
    }
    Err(_) => fail("expected dead letters")
  }
  // No retry is pending.
  assert_eq(queue.tick(2000L).ran, 0)
}

///|
async test "BV-47 exponential retry then dead letter shape" {
  let attempts_seen : Array[Int32] = []
  let declared = must(
    job_decl(
      name="flaky",
      payload_schema=@validation.null_schema(),
      handler=ctx => {
        attempts_seen.push(ctx.attempts)
        raise_failure("always fails")
      },
      max_attempts=3,
      retry_delay_ms=1000L,
    ),
  )
  let queue = must(JobQueue::new([declared], producer=memory_producer()))
  ignore(queue.enqueue("flaky", @json.Json::null(), now_ms=0L))
  assert_eq(queue.tick(0L).retried, 1)
  assert_eq(queue.tick(999L).ran, 0)
  assert_eq(queue.tick(1000L).retried, 1)
  // Second retry waits 2000 ms.
  assert_eq(queue.tick(2999L).ran, 0)
  assert_eq(queue.tick(3000L).dead_lettered, 1)
  assert_eq(attempts_seen, [1, 2, 3])
  match queue.dead_letters() {
    Ok(letters) => {
      assert_eq(letters.length(), 1)
      let shape = letters[0].to_json()
      assert_eq(@validation.json_field(shape, "attempts"), Some(num(3.0)))
      assert_eq(@validation.json_field(shape, "name"), Some(str("flaky")))
      assert_true(@validation.json_field(shape, "errorName") is Some(_))
      assert_eq(
        @validation.json_field(shape, "idempotencyKey"),
        Some(@json.Json::null()),
      )
    }
    Err(_) => fail("expected dead letters")
  }
}

///|
async test "BV-48/BV-49 job idempotency dedupe and key rules" {
  let runs : Ref[Int32] = { val: 0, }
  let declared = must(
    job_decl(
      name="charge",
      payload_schema=s_obj([("amount", must(@validation.number_schema()))]),
      handler=_ => runs.val += 1,
      idempotency=Some(
        must(job_idempotency(pending_ms=60000L, completed_ms=60000L)),
      ),
    ),
  )
  let plain = must(
    job_decl(name="plain", payload_schema=@validation.null_schema(), handler=fn(
      _,
    ) {
      ()
    }),
  )
  let queue = must(JobQueue::new([declared, plain], producer=memory_producer()))
  let first = queue.enqueue(
    "charge",
    obj([("amount", num(100.0))]),
    idempotency_key=Some("order-1"),
    now_ms=0L,
  )
  let first_id = match first {
    Ok(Enqueued(id, _)) => id
    _ => abort("expected enqueue")
  }
  let duplicate = queue.enqueue(
    "charge",
    obj([("amount", num(100.0))]),
    idempotency_key=Some("order-1"),
    now_ms=0L,
  )
  match duplicate {
    Ok(DuplicateEnqueue(id)) => assert_eq(id, first_id)
    _ => fail("expected duplicate")
  }
  let mismatch = queue.enqueue(
    "charge",
    obj([("amount", num(200.0))]),
    idempotency_key=Some("order-1"),
    now_ms=0L,
  )
  assert_true(mismatch is Err(_))
  assert_true(
    queue.enqueue("charge", obj([("amount", num(1.0))]), now_ms=0L) is Err(_),
  )
  assert_true(
    queue.enqueue(
      "plain",
      @json.Json::null(),
      idempotency_key=Some("k"),
      now_ms=0L,
    )
    is Err(_),
  )
  ignore(queue.tick(0L))
  assert_eq(runs.val, 1)
}

///|
test "cron fields, steps, and day conversion at their bounds" {
  assert_true(parse_cron("*/1 * * * *", time_zone="UTC") is Ok(_))
  assert_true(parse_cron("*/1000 * * * *", time_zone="UTC") is Ok(_))
  assert_true(parse_cron("*/0 * * * *", time_zone="UTC") is Err(_))
  assert_true(parse_cron("*/1001 * * * *", time_zone="UTC") is Err(_))
  assert_true(parse_cron("0 0 0 * *", time_zone="UTC") is Err(_))
  assert_true(parse_cron("0 0 * 0 *", time_zone="UTC") is Err(_))
  let sunday = epoch_ms(2023, 1, 1, 0, 0)
  assert_true(must_cron("0 0 * * 0").matches(sunday))
  assert_true(must_cron("0 0 * * 7").matches(sunday))
  assert_false(must_cron("0 0 * * 1").matches(sunday))
  let ranged = must_cron("5-10 * * * *")
  assert_true(ranged.matches(epoch_ms(2023, 1, 2, 3, 10)))
  assert_false(ranged.matches(epoch_ms(2023, 1, 2, 3, 4)))
  assert_false(ranged.matches(epoch_ms(2023, 1, 2, 3, 11)))
  assert_false(must_cron("* * * * *").matches(sunday + 1L))
  assert_eq(must_cron("30 4 1,15 * 5").trigger_expressions(), [
    "30 4 1,15 * *", "30 4 * * 5",
  ])
  assert_eq(must_cron("30 4 1,15 * *").trigger_expressions(), ["30 4 1,15 * *"])
  assert_eq(must_cron("30 4 * * 5").trigger_expressions(), ["30 4 * * 5"])
  let before_epoch = must_cron("59 23 31 12 *")
  assert_true(before_epoch.matches(-60000L))
  assert_eq(before_epoch.next_after(-120000L), -60000L)
  assert_eq(before_epoch.prev_at_or_before(-60000L), Some(-60000L))
  assert_eq(must_cron("0 0 * * *").prev_at_or_before(sunday), Some(sunday))
  let month_days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  let mut year = 2023
  let mut month = 1
  let mut day = 1
  for offset in 0..<1100 {
    let epoch = sunday + offset.to_int64() * 86400000L
    let expr = must_cron("0 0 \{day} \{month} *")
    assert_true(expr.matches(epoch))
    assert_eq(expr.next_after(epoch - 60000L), epoch)
    assert_eq(expr.prev_at_or_before(epoch), Some(epoch))
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
    let limit = if month == 2 && leap { 29 } else { month_days[month - 1] }
    day += 1
    if day > limit {
      day = 1
      month += 1
      if month > 12 {
        month = 1
        year += 1
      }
    }
  }
}

///|
test "cron day conversion at century and cycle boundaries" {
  let leap_day = must_cron("0 0 29 2 *")
  // 2000 and 2400 are leap years; 1900 and 2100 are not.
  assert_true(leap_day.matches(epoch_ms(2000, 2, 29, 0, 0)))
  assert_true(leap_day.matches(epoch_ms(2400, 2, 29, 0, 0)))
  assert_eq(
    leap_day.next_after(epoch_ms(1900, 2, 28, 0, 0)),
    epoch_ms(1904, 2, 29, 0, 0),
  )
  assert_eq(
    leap_day.next_after(epoch_ms(2100, 2, 28, 0, 0)),
    epoch_ms(2104, 2, 29, 0, 0),
  )
  assert_true(must_cron("0 0 1 3 *").matches(epoch_ms(2000, 3, 1, 0, 0)))
  assert_true(must_cron("0 0 1 3 *").matches(epoch_ms(1900, 3, 1, 0, 0)))
  assert_true(must_cron("0 0 31 12 *").matches(epoch_ms(1999, 12, 31, 0, 0)))
  assert_true(must_cron("0 0 1 1 *").matches(epoch_ms(2000, 1, 1, 0, 0)))
}
