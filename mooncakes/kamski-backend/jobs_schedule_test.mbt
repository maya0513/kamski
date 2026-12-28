///|
/// Conformance vectors BV-50/BV-51 and the jobs harness (B-45).
async test "BV-50 overlap skip and occurrence dedupe" {
  let runs : Ref[Int32] = { val: 0, }
  let declared = must(
    job_decl(name="report", payload_schema=@validation.null_schema(), handler=fn(
      _,
    ) {
      runs.val += 1
    }),
  )
  let schedule = schedule_decl(
    job="report",
    cron=must_cron("* * * * *"),
    payload=@json.Json::null(),
    overlap=SkipOverlap,
  )
  let queue = must(
    JobQueue::new([declared], producer=memory_producer(), schedules=[schedule]),
  )
  let t0 = epoch_ms(2027, 1, 1, 0, 0)
  // First tick establishes the baseline; the next minute fires.
  ignore(queue.tick(t0))
  let fired = queue.tick(t0 + 60000L)
  assert_eq(fired.fired_schedules, 1)
  assert_eq(runs.val, 1)
  // Same occurrence fired again by hand does not re-run.
  let again = queue.fire_schedule(schedule.identity(), t0 + 60000L)
  match again {
    Ok(DuplicateFire) => ()
    _ => fail("expected duplicate fire")
  }
  // Enqueue a pending occurrence entry, then the next occurrence
  // is dropped by the overlap rule.
  ignore(
    queue.restore_pending(
      id="pending-1",
      name="report",
      payload=@json.Json::null(),
      run_at_ms=t0 + 3600000L,
      schedule_id=Some(schedule.identity()),
      scheduled_at_ms=Some(t0 + 60000L),
    ),
  )
  let dropped = queue.tick(t0 + 120000L)
  assert_eq(dropped.dropped, 1)
}

///|
async test "BV-50 catch-up latest fires the missed occurrence once" {
  let runs : Ref[Int32] = { val: 0, }
  let declared = must(
    job_decl(name="digest", payload_schema=@validation.null_schema(), handler=fn(
      _,
    ) {
      runs.val += 1
    }),
  )
  let schedule = schedule_decl(
    job="digest",
    cron=must_cron("0 9 * * *"),
    payload=@json.Json::null(),
    catch_up=LatestCatchUp,
  )
  let queue = must(
    JobQueue::new([declared], producer=memory_producer(), schedules=[schedule]),
  )
  let report = queue.tick(epoch_ms(2027, 1, 2, 12, 0))
  assert_eq(report.fired_schedules, 1)
  assert_eq(runs.val, 1)
}

///|
test "BV-51 direct delivery rejects retrying jobs" {
  let declared = must(
    job_decl(
      name="direct",
      payload_schema=@validation.null_schema(),
      handler=_ => (),
      max_attempts=2,
    ),
  )
  let schedule = schedule_decl(
    job="direct",
    cron=must_cron("0 * * * *"),
    payload=@json.Json::null(),
    delivery=DirectDelivery,
  )
  let rejected = JobQueue::new([declared], producer=memory_producer(), schedules=[
    schedule,
  ])
  assert_true(rejected is Err(_))
}

///|
async test "jobs harness refuses substitution and null hooks" {
  let declared = must(
    job_decl(name="send", payload_schema=@validation.null_schema(), handler=fn(
      _,
    ) {
      ()
    }),
  )
  let producer = must(
    producer_decl(
      transport=CustomQueue("custom"),
      hooks=producer_hooks(
        dead_letters=None,
        drain=None,
        enqueue_occurrence=None,
        pending_count=None,
      ),
      send=Some(fn(_) { Ok(()) }),
    ),
  )
  let queue = must(JobQueue::new([declared], producer~))
  assert_true(jobs_harness(queue, mode=MemoryHarness) is Err(_))
  let harness = must(jobs_harness(queue, mode=DeclaredHarness))
  let thrown = try {
    ignore(harness.dead_letters())
    false
  } catch {
    _ => true
  }
  assert_true(thrown)
  let enqueued = harness.enqueue("send", @json.Json::null(), now_ms=0L)
  assert_true(enqueued is Ok(_))
}

///|
async test "health answers before endpoints, hooks observe" {
  let events : Array[DispatchEvent] = []
  let declared = must(
    endpoint(
      method=@core.Method::Get,
      path="/healthz",
      input=no_input(),
      output=JsonOutput(s_obj([])),
      auth=Public,
      handler=_ => json_response(obj([])),
    ),
  )
  let collision = Router::new([declared], health=Some(must(health_decl())))
  assert_true(collision is Err(_))
  let page = must(
    endpoint(
      method=@core.Method::Get,
      path="/page",
      input=no_input(),
      output=JsonOutput(s_obj([])),
      auth=Public,
      handler=_ => json_response(obj([])),
    ),
  )
  let router = must(
    Router::new(
      [page],
      health=Some(must(health_decl(readiness=Some(fn() { false })))),
      on_dispatch=Some(fn(event) { events.push(event) }),
    ),
  )
  let live = dispatch_at(router, make_request(@core.Method::Get, "/healthz"))
  assert_eq(live.status, 200)
  let ready = dispatch_at(router, make_request(@core.Method::Get, "/readyz"))
  assert_eq(ready.status, 503)
  assert_eq(events.length(), 2)
  assert_eq(events[0].status, 200)
}
