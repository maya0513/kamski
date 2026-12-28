///|
/// Conformance vectors BV-20..BV-27: endpoint idempotency.
fn idempotent_router(
  counter : Ref[Int32],
  completed_ms~ : Int64 = 60000L,
  max_response_bytes~ : Int64 = 1024L,
  rate_limits~ : Array[RateLimitDecl] = [],
) -> Router {
  let store = must(@stores.MemoryStore::new())
  let idem_store : &@stores.IdempotencyStore = store
  let declared = must(
    endpoint(
      method=@core.Method::Post,
      path="/orders",
      input=json_input(s_obj([("item", s_str())])),
      output=JsonOutput(s_obj([("count", must(@validation.number_schema()))])),
      auth=Public,
      errors=[declared_error(409, s_obj([("error", s_str())]))],
      rate_limits~,
      idempotency=Some(
        must(
          idempotency(
            store=idem_store,
            principal=fn(_) { Ok("ren") },
            pending_ms=10000L,
            completed_ms~,
            max_response_bytes~,
          ),
        ),
      ),
      handler=ctx => {
        counter.val += 1
        let item = match @validation.json_field(ctx.body, "item") {
          Some(@json.Json::String(value)) => value
          _ => ""
        }
        if item == "conflict" {
          declared_error_response(409, obj([("error", str("slot_taken"))]))
        } else if item == "boom" {
          fail_handler("handler failed")
        } else {
          json_response(obj([("count", num(counter.val.to_double()))]))
        }
      },
    ),
  )
  must(Router::new([declared]))
}

///|
async fn post_order(
  router : Router,
  item : String,
  key~ : String? = Some("key-1"),
  now_ms~ : Int64 = 1000L,
) -> @core.Response {
  let headers : Array[(String, String)] = [("content-type", "application/json")]
  match key {
    Some(value) => headers.push(("idempotency-key", value))
    None => ()
  }
  dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/orders",
      headers~,
      body=@utf8.encode("{\"item\":\"" + item + "\"}"),
    ),
    now_ms~,
  )
}

///|
async test "BV-20 replay returns the stored response once" {
  let counter : Ref[Int32] = { val: 0, }
  let router = idempotent_router(counter)
  let first = post_order(router, "book")
  assert_eq(first.status, 200)
  assert_eq(first.headers.get("idempotency-replayed"), None)
  let second = post_order(router, "book")
  assert_eq(second.status, 200)
  assert_eq(second.body_text(), first.body_text())
  assert_eq(second.headers.get("idempotency-replayed"), Some("true"))
  assert_eq(counter.val, 1)
}

///|
async test "BV-21 reused key with different input is 422" {
  let counter : Ref[Int32] = { val: 0, }
  let router = idempotent_router(counter)
  assert_eq(post_order(router, "book").status, 200)
  let reused = post_order(router, "pen")
  assert_eq(reused.status, 422)
  assert_eq(error_code(reused), "idempotency_key_reused")
  assert_eq(counter.val, 1)
}

///|
async test "BV-22 key required, invalid, and not declared" {
  let counter : Ref[Int32] = { val: 0, }
  let router = idempotent_router(counter)
  let missing = post_order(router, "book", key=None)
  assert_eq(missing.status, 400)
  assert_eq(error_code(missing), "idempotency_key_required")
  let invalid = post_order(router, "book", key=Some("has space"))
  assert_eq(invalid.status, 400)
  assert_eq(error_code(invalid), "idempotency_key_invalid")
  let plain = must(Router::new([echo_endpoint()]))
  let undeclared = dispatch_at(
    plain,
    make_request(
      @core.Method::Post,
      "/echo",
      headers=[
        ("content-type", "application/json"),
        ("idempotency-key", "key-1"),
      ],
      body=@utf8.encode("{\"name\":\"ren\"}"),
    ),
  )
  assert_eq(undeclared.status, 400)
  assert_eq(error_code(undeclared), "idempotency_key_not_declared")
}

///|
async test "BV-23 declared error responses replay" {
  let counter : Ref[Int32] = { val: 0, }
  let router = idempotent_router(counter)
  let first = post_order(router, "conflict")
  assert_eq(first.status, 409)
  let second = post_order(router, "conflict")
  assert_eq(second.status, 409)
  assert_eq(second.headers.get("idempotency-replayed"), Some("true"))
  assert_eq(counter.val, 1)
}

///|
async test "BV-24 handler failure releases the claim" {
  let counter : Ref[Int32] = { val: 0, }
  let router = idempotent_router(counter)
  assert_eq(post_order(router, "boom").status, 500)
  let retry = post_order(router, "book")
  assert_eq(retry.status, 200)
  assert_eq(counter.val, 2)
}

///|
async test "BV-25 zero retention and oversized responses re-execute" {
  let counter : Ref[Int32] = { val: 0, }
  let router = idempotent_router(counter, completed_ms=0L)
  assert_eq(post_order(router, "book").status, 200)
  assert_eq(post_order(router, "book").status, 200)
  assert_eq(counter.val, 2)
  let small_counter : Ref[Int32] = { val: 0, }
  let small = idempotent_router(small_counter, max_response_bytes=4L)
  assert_eq(post_order(small, "book").status, 200)
  assert_eq(post_order(small, "book").status, 200)
  assert_eq(small_counter.val, 2)
}

///|
async test "BV-26 replay consumes no rate limit" {
  let store = must(@stores.MemoryStore::new())
  let rate : &@stores.RateLimitStore = store
  let counter : Ref[Int32] = { val: 0, }
  let router = idempotent_router(counter, rate_limits=[
    must(rate_limit(store=rate, limit=1, window_seconds=60L)),
  ])
  assert_eq(post_order(router, "book").status, 200)
  // The single rate token is spent, but the replay still answers.
  let replay = post_order(router, "book")
  assert_eq(replay.status, 200)
  assert_eq(replay.headers.get("idempotency-replayed"), Some("true"))
  // A different key reaches the gate and is rejected; its claim is
  // not held, so after the window it executes.
  assert_eq(post_order(router, "book", key=Some("key-2")).status, 429)
  assert_eq(
    post_order(router, "book", key=Some("key-2"), now_ms=62000L).status,
    200,
  )
}

///|
test "BV-27 idempotency declaration rejections" {
  let store = must(@stores.MemoryStore::new())
  let idem_store : &@stores.IdempotencyStore = store
  let declared = must(
    idempotency(
      store=idem_store,
      principal=fn(_) { Ok("ren") },
      pending_ms=1000L,
      completed_ms=1000L,
      max_response_bytes=100L,
    ),
  )
  let get_declared = endpoint(
    method=@core.Method::Get,
    path="/a",
    input=no_input(),
    output=JsonOutput(s_obj([])),
    auth=Public,
    idempotency=Some(declared),
    handler=_ => json_response(obj([])),
  )
  assert_true(get_declared is Err(_))
  let multipart = endpoint(
    method=@core.Method::Post,
    path="/b",
    input=multipart_input(s_obj([("name", s_str())])),
    output=JsonOutput(s_obj([])),
    auth=Public,
    idempotency=Some(declared),
    handler=_ => json_response(obj([])),
  )
  assert_true(multipart is Err(_))
  let sse = endpoint(
    method=@core.Method::Post,
    path="/c",
    input=json_input(s_obj([])),
    output=SseOutput([("tick", s_obj([]))]),
    auth=Public,
    idempotency=Some(declared),
    handler=_ => sse_response([]),
  )
  assert_true(sse is Err(_))
}

///|
async test "BV-21 in-progress duplicate is 409" {
  let store = must(@stores.MemoryStore::new())
  let idem_store : &@stores.IdempotencyStore = store
  let router_ref : Ref[Router?] = { val: None, }
  let inner_status : Ref[Int32] = { val: 0, }
  let declared = must(
    endpoint(
      method=@core.Method::Post,
      path="/slow",
      input=json_input(s_obj([])),
      output=JsonOutput(s_obj([("ok", @validation.boolean_schema())])),
      auth=Public,
      idempotency=Some(
        must(
          idempotency(
            store=idem_store,
            principal=fn(_) { Ok("ren") },
            pending_ms=10000L,
            completed_ms=60000L,
            max_response_bytes=1024L,
          ),
        ),
      ),
      handler=_ => {
        match router_ref.val {
          Some(router) => {
            let inner = router.dispatch(
              make_request(
                @core.Method::Post,
                "/slow",
                headers=[
                  ("content-type", "application/json"),
                  ("idempotency-key", "key-1"),
                ],
                body=@utf8.encode("{}"),
              ),
              dispatch_context(now_ms=1000L),
            )
            inner_status.val = inner.status
          }
          None => ()
        }
        json_response(obj([("ok", @json.Json::boolean(true))]))
      },
    ),
  )
  let router = must(Router::new([declared]))
  router_ref.val = Some(router)
  let outer = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/slow",
      headers=[
        ("content-type", "application/json"),
        ("idempotency-key", "key-1"),
      ],
      body=@utf8.encode("{}"),
    ),
  )
  assert_eq(outer.status, 200)
  assert_eq(inner_status.val, 409)
}

///|
async test "BV-23 noContent responses replay" {
  let store = must(@stores.MemoryStore::new())
  let idem_store : &@stores.IdempotencyStore = store
  let counter : Ref[Int32] = { val: 0, }
  let declared = must(
    endpoint(
      method=@core.Method::Post,
      path="/touch",
      input=json_input(s_obj([])),
      output=NoContentOutput,
      auth=Public,
      status=204,
      idempotency=Some(
        must(
          idempotency(
            store=idem_store,
            principal=fn(_) { Ok("ren") },
            pending_ms=10000L,
            completed_ms=60000L,
            max_response_bytes=1024L,
          ),
        ),
      ),
      handler=_ => {
        counter.val += 1
        no_content_response()
      },
    ),
  )
  let router = must(Router::new([declared]))
  let request = fn() {
    make_request(
      @core.Method::Post,
      "/touch",
      headers=[
        ("content-type", "application/json"),
        ("idempotency-key", "key-1"),
      ],
      body=@utf8.encode("{}"),
    )
  }
  assert_eq(dispatch_at(router, request()).status, 204)
  let replay = dispatch_at(router, request())
  assert_eq(replay.status, 204)
  assert_eq(replay.headers.get("idempotency-replayed"), Some("true"))
  assert_eq(counter.val, 1)
}
