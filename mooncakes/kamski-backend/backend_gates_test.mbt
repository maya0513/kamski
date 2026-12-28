///|
/// Conformance vectors BV-13..BV-27: rate limits and idempotency.
fn limited_router(
  limits : Array[RateLimitDecl],
  counter : Ref[Int32],
) -> Router {
  let declared = must(
    endpoint(
      method=@core.Method::Post,
      path="/limited",
      input=json_input(s_obj([("fail", @validation.boolean_schema())])),
      output=JsonOutput(s_obj([("ok", @validation.boolean_schema())])),
      auth=Public,
      errors=[declared_error(409, s_obj([("error", s_str())]))],
      rate_limits=limits,
      handler=ctx => {
        counter.val += 1
        match @validation.json_field(ctx.body, "fail") {
          Some(@json.Json::True) =>
            declared_error_response(409, obj([("error", str("nope"))]))
          _ => json_response(obj([("ok", @json.Json::boolean(true))]))
        }
      },
    ),
  )
  must(Router::new([declared], transport=transport_decl(ip_source=TransportIp)))
}

///|
async fn post_limited(
  router : Router,
  fail : Bool,
  now_ms~ : Int64 = 1000L,
  client_ip~ : String? = None,
) -> @core.Response {
  dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/limited",
      headers=[("content-type", "application/json")],
      body=@utf8.encode(
        if fail {
          "{\"fail\":true}"
        } else {
          "{\"fail\":false}"
        },
      ),
    ),
    now_ms~,
    client_ip~,
  )
}

///|
async test "BV-13 requests limit rejects with retry-after" {
  let store = must(@stores.MemoryStore::new())
  let rate : &@stores.RateLimitStore = store
  let counter : Ref[Int32] = { val: 0, }
  let router = limited_router(
    [must(rate_limit(store=rate, limit=2, window_seconds=60L))],
    counter,
  )
  assert_eq(post_limited(router, false).status, 200)
  assert_eq(post_limited(router, false).status, 200)
  let rejected = post_limited(router, false)
  assert_eq(rejected.status, 429)
  assert_eq(error_code(rejected), "rate_limited")
  assert_true(rejected.headers.get("retry-after") is Some(_))
  assert_eq(counter.val, 2)
  // Sliding window: capacity returns as events age out.
  assert_eq(post_limited(router, false, now_ms=62000L).status, 200)
}

///|
async test "BV-14/BV-16 every limit evaluated, longest retry-after" {
  let store = must(@stores.MemoryStore::new())
  let rate : &@stores.RateLimitStore = store
  let counter : Ref[Int32] = { val: 0, }
  let router = limited_router(
    [
      must(rate_limit(store=rate, limit=1, window_seconds=60L)),
      must(rate_limit(store=rate, limit=2, window_seconds=120L)),
    ],
    counter,
  )
  assert_eq(post_limited(router, false).status, 200)
  // First limit now rejects; the second still consumes.
  let rejected = post_limited(router, false)
  assert_eq(rejected.status, 429)
  // Second bucket has two events, so at t=61s the first limit has
  // room but the second still rejects with the longer wait.
  let still = post_limited(router, false, now_ms=62000L)
  assert_eq(still.status, 429)
  let retry = still.headers.get("retry-after").unwrap()
  assert_true(retry != "0")
}

///|
async test "BV-15 failures limit records declared errors only" {
  let store = must(@stores.MemoryStore::new())
  let rate : &@stores.RateLimitStore = store
  let counter : Ref[Int32] = { val: 0, }
  let router = limited_router(
    [
      must(
        rate_limit(
          store=rate,
          limit=2,
          window_seconds=60L,
          counting=CountFailures,
          reset_on_success=true,
        ),
      ),
    ],
    counter,
  )
  assert_eq(post_limited(router, true).status, 409)
  assert_eq(post_limited(router, false).status, 200)
  // Success reset the bucket: two more failures fit.
  assert_eq(post_limited(router, true).status, 409)
  assert_eq(post_limited(router, true).status, 409)
  let rejected = post_limited(router, true)
  assert_eq(rejected.status, 429)
  // The gate rejection itself records nothing: after the window
  // the endpoint answers again.
  assert_eq(post_limited(router, false, now_ms=62000L).status, 200)
}

///|
async test "BV-17/BV-18 ip key missing handling and IPv6 /64" {
  let store = must(@stores.MemoryStore::new())
  let rate : &@stores.RateLimitStore = store
  let counter : Ref[Int32] = { val: 0, }
  let rejecting = limited_router(
    [
      must(
        rate_limit(
          store=rate,
          limit=5,
          window_seconds=60L,
          key=IpKey(RejectMissingIp),
        ),
      ),
    ],
    counter,
  )
  assert_eq(post_limited(rejecting, false).status, 429)
  let shared = limited_router(
    [
      must(
        rate_limit(
          store=rate,
          limit=1,
          window_seconds=60L,
          key=IpKey(SharedBucket),
        ),
      ),
    ],
    counter,
  )
  assert_eq(post_limited(shared, false).status, 200)
  assert_eq(post_limited(shared, false).status, 429)
  let v6 = limited_router(
    [
      must(
        rate_limit(
          store=rate,
          limit=1,
          window_seconds=60L,
          key=IpKey(RejectMissingIp),
        ),
      ),
    ],
    counter,
  )
  assert_eq(
    post_limited(v6, false, client_ip=Some("2001:db8:1:2::1")).status,
    200,
  )
  assert_eq(
    post_limited(v6, false, client_ip=Some("2001:db8:1:2:ffff::9")).status,
    429,
  )
  assert_eq(
    post_limited(v6, false, client_ip=Some("2001:db8:1:3::1")).status,
    200,
  )
}

///|
async test "BV-19 key function failure is 500, handler does not run" {
  let store = must(@stores.MemoryStore::new())
  let rate : &@stores.RateLimitStore = store
  let counter : Ref[Int32] = { val: 0, }
  let router = limited_router(
    [
      must(
        rate_limit(
          store=rate,
          limit=5,
          window_seconds=60L,
          key=CustomKey(fn(_) { Err("no key today") }),
        ),
      ),
    ],
    counter,
  )
  let response = post_limited(router, false)
  assert_eq(response.status, 500)
  assert_eq(counter.val, 0)
}

///|
struct FailingRateStore {}

///|
impl @stores.RateLimitStore for FailingRateStore with fn scope(_self) {
  @stores.Scope::Process
}

///|
impl @stores.RateLimitStore for FailingRateStore with fn consume(
  _self,
  _key,
  _limit,
  _window_ms,
  _now_ms,
) {
  Err(@stores.StoreError::Unavailable("down"))
}

///|
impl @stores.RateLimitStore for FailingRateStore with fn peek(
  _self,
  _key,
  _limit,
  _window_ms,
  _now_ms,
) {
  Err(@stores.StoreError::Unavailable("down"))
}

///|
impl @stores.RateLimitStore for FailingRateStore with fn record(
  _self,
  _key,
  _window_ms,
  _now_ms,
) {
  Err(@stores.StoreError::Unavailable("down"))
}

///|
impl @stores.RateLimitStore for FailingRateStore with fn reset(_self, _key) {
  Err(@stores.StoreError::Unavailable("down"))
}

///|
async test "BV-19 store failure is 500, handler does not run" {
  let failing : &@stores.RateLimitStore = FailingRateStore::{ }
  let counter : Ref[Int32] = { val: 0, }
  let router = limited_router(
    [must(rate_limit(store=failing, limit=5, window_seconds=60L))],
    counter,
  )
  assert_eq(post_limited(router, false).status, 500)
  assert_eq(counter.val, 0)
}
