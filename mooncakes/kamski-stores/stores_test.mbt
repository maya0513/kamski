///|
/// Conformance vectors SV-01..SV-17 from .local/spec/VECTORS.md.
fn must_store(
  max_entries~ : Int32 = 100,
  max_tracked_tags~ : Int32 = 1024,
) -> MemoryStore {
  match MemoryStore::new(max_entries~, max_tracked_tags~) {
    Ok(store) => store
    Err(e) => abort(e.message())
  }
}

///|
fn session_record(id : String, expires_at_ms : Int64) -> SessionRecord {
  {
    id,
    data: @validation.json_object([("user", @json.Json::string("ren"))]),
    created_at_ms: 0L,
    expires_at_ms,
  }
}

///|
test "SV-01/02 scope declaration and deferred binding" {
  assert_true(require_scope(None, "custom store") is Err(_))
  assert_eq(
    require_scope(Some(Scope::Shared), "custom store").unwrap(),
    Scope::Shared,
  )
  let deferred : Deferred[MemoryStore] = Deferred::new(Scope::Shared, fn(
    store,
  ) {
    let sessions : &SessionStore = store
    sessions.scope()
  })
  match deferred.bind(must_store()) {
    Err(e) => {
      assert_eq(e.kind, "scope_mismatch")
      assert_true(e.message().contains("shared"))
      assert_true(e.message().contains("process"))
    }
    Ok(_) => abort("expected scope mismatch")
  }
  assert_true(deferred.get() is Err(_))
  let process_deferred : Deferred[MemoryStore] = Deferred::new(Scope::Process, fn(
    store,
  ) {
    let sessions : &SessionStore = store
    sessions.scope()
  })
  assert_true(process_deferred.bind(must_store()) is Ok(_))
  assert_true(process_deferred.get() is Ok(_))
  assert_true(process_deferred.bind(must_store()) is Err(_))
}

///|
test "SV-03 memory kv capacity and eviction" {
  assert_true(MemoryKv::new(0) is Err(_))
  let kv = MemoryKv::new(2).unwrap()
  kv.put("a", @json.Json::number(1))
  kv.put("b", @json.Json::number(2))
  kv.put("c", @json.Json::number(3))
  assert_eq(kv.get("a"), None)
  assert_eq(kv.get("b"), Some(@json.Json::number(2)))
  assert_eq(kv.get("c"), Some(@json.Json::number(3)))
}

///|
struct FailingSessionStore {}

///|
impl SessionStore for FailingSessionStore with fn scope(_self) {
  Scope::Shared
}

///|
impl SessionStore for FailingSessionStore with fn create(_self, _record) {
  Err(StoreError::Unavailable("backend down"))
}

///|
impl SessionStore for FailingSessionStore with fn read(_self, _id, _now) {
  Err(StoreError::Unavailable("backend down"))
}

///|
impl SessionStore for FailingSessionStore with fn update_if_present(
  _self,
  _id,
  _data,
  _expires,
  _now,
) {
  Err(StoreError::Unavailable("backend down"))
}

///|
impl SessionStore for FailingSessionStore with fn delete(_self, _id) {
  Err(StoreError::Unavailable("backend down"))
}

///|
async test "SV-04/05/15/17 session failure, resurrection, arguments, isolation" {
  let failing : &SessionStore = FailingSessionStore::{ }
  match failing.read("s1", 0L) {
    Err(error) => assert_eq(error.kind_name(), "unavailable")
    Ok(_) => abort("failure must not look like absence")
  }
  let memory = must_store()
  let sessions : &SessionStore = memory
  assert_true(sessions.create(session_record("s1", 1000L)) is Ok(_))
  assert_true(sessions.delete("s1") is Ok(_))
  let updated = sessions
    .update_if_present("s1", @json.Json::null(), 2000L, 100L)
    .unwrap()
  assert_false(updated)
  assert_eq(sessions.read("s1", 100L).unwrap(), None)
  // Expired records do not resurrect either.
  assert_true(sessions.create(session_record("s2", 1000L)) is Ok(_))
  assert_false(
    sessions.update_if_present("s2", @json.Json::null(), 5000L, 1000L).unwrap(),
  )
  assert_eq(sessions.read("s2", 1000L).unwrap(), None)
  // Argument violations are InvalidArgument naming the argument.
  match sessions.read("", 0L) {
    Err(StoreError::InvalidArgument(invalid)) =>
      assert_eq(invalid.argument, "id")
    _ => abort("expected InvalidArgument")
  }
  // Corrupt stored data is Corrupt, not absence.
  memory.restore_raw_session("bad", @json.Json::string("garbage"))
  match sessions.read("bad", 0L) {
    Err(error) => assert_eq(error.kind_name(), "corrupt")
    Ok(_) => abort("corrupt session must not look absent")
  }
  // Values are copied in and out.
  let data = @validation.json_object([("n", @json.Json::number(1))])
  assert_true(
    sessions.create({ id: "s3", data, created_at_ms: 0L, expires_at_ms: 1000L, })
    is Ok(_),
  )
  match data {
    @json.Json::Object(fields) => fields["n"] = @json.Json::number(99)
    _ => abort("object expected")
  }
  let read_back = sessions.read("s3", 0L).unwrap().unwrap()
  assert_eq(
    @validation.json_field(read_back.data, "n"),
    Some(@json.Json::number(1)),
  )
  match read_back.data {
    @json.Json::Object(fields) => fields["n"] = @json.Json::number(42)
    _ => abort("object expected")
  }
  let reread = sessions.read("s3", 0L).unwrap().unwrap()
  assert_eq(
    @validation.json_field(reread.data, "n"),
    Some(@json.Json::number(1)),
  )
}

///|
async test "SV-06 sliding window rate limit" {
  let memory = must_store()
  let limits : &RateLimitStore = memory
  let window = 60000L
  assert_true(limits.consume("k", 2, window, 0L).unwrap().allowed)
  assert_true(limits.consume("k", 2, window, 10000L).unwrap().allowed)
  let denied = limits.consume("k", 2, window, 20000L).unwrap()
  assert_false(denied.allowed)
  assert_eq(denied.retry_after_ms, 40000L)
  assert_true(limits.consume("k", 2, window, 61000L).unwrap().allowed)
  // peek does not record; record and reset are separate steps.
  assert_false(limits.peek("k", 2, window, 61000L).unwrap().allowed)
  assert_true(limits.reset("k") is Ok(_))
  assert_true(limits.peek("k", 2, window, 61000L).unwrap().allowed)
  assert_true(limits.record("k", window, 61000L) is Ok(_))
  assert_true(limits.record("k", window, 61000L) is Ok(_))
  assert_false(limits.peek("k", 2, window, 61000L).unwrap().allowed)
  match limits.consume("k", 0, window, 0L) {
    Err(StoreError::InvalidArgument(invalid)) =>
      assert_eq(invalid.argument, "limit")
    _ => abort("expected InvalidArgument")
  }
}

///|
async test "SV-07..09 idempotency claims" {
  let memory = must_store()
  let store : &IdempotencyStore = memory
  let first = store.claim("k", "claim-1", "fp-a", 1000L, 0L).unwrap()
  assert_true(first is ClaimOutcome::Won)
  match store.claim("k", "claim-2", "fp-a", 1000L, 10L).unwrap() {
    Existing(record) => {
      assert_eq(record.claim_id, "claim-1")
      assert_eq(record.fingerprint, "fp-a")
    }
    ClaimOutcome::Won => abort("second claim must lose")
  }
  // Lease expires; a new claim wins and the old claim is powerless.
  assert_true(
    store.claim("k", "claim-3", "fp-a", 1000L, 2000L).unwrap()
    is ClaimOutcome::Won,
  )
  let response : StoredResponse = {
    status: 201,
    headers: @core.Headers::empty(),
    body: b"{}",
  }
  assert_false(store.complete("k", "claim-1", response, 5000L, 2100L).unwrap())
  assert_false(store.release("k", "claim-1").unwrap())
  assert_true(store.complete("k", "claim-3", response, 5000L, 2100L).unwrap())
  let completed = store.get("k", 2200L).unwrap().unwrap()
  assert_true(completed.completed)
  assert_eq(completed.response.unwrap().status, 201)
  // Entry cap evicts nearest expiry first.
  let small : &IdempotencyStore = must_store(max_entries=2)
  assert_true(
    small.claim("a", "c1", "fp", 100000L, 0L).unwrap() is ClaimOutcome::Won,
  )
  assert_true(
    small.claim("b", "c2", "fp", 1000L, 0L).unwrap() is ClaimOutcome::Won,
  )
  assert_true(
    small.claim("c", "c3", "fp", 50000L, 0L).unwrap() is ClaimOutcome::Won,
  )
  assert_eq(small.get("b", 0L).unwrap(), None)
  assert_true(small.get("a", 0L).unwrap() is Some(_))
  assert_true(small.get("c", 0L).unwrap() is Some(_))
}

///|
async test "SV-10 auth state take is one-time" {
  let memory = must_store()
  let store : &AuthStateStore = memory
  assert_true(
    store.put("state-1", @json.Json::string("verifier"), 60000L, 0L) is Ok(_),
  )
  assert_eq(
    store.take("state-1", 1000L).unwrap(),
    Some(@json.Json::string("verifier")),
  )
  assert_eq(store.take("state-1", 1000L).unwrap(), None)
  assert_true(store.put("state-2", @json.Json::null(), 1000L, 0L) is Ok(_))
  assert_eq(store.take("state-2", 1000L).unwrap(), None)
}

///|
async test "SV-11..13 page cache generations, epoch reset, corrupt miss" {
  let memory = must_store(max_tracked_tags=2)
  let cache : &PageCacheStore = memory
  let snapshot = cache.snapshot(["halls"]).unwrap()
  assert_true(cache.bump_tag("halls") is Ok(_))
  let entry : PageCacheEntry = {
    key: "/halls",
    status: 200,
    headers: @core.Headers::new([("content-type", "text/html")]),
    body: b"<html></html>",
    stored_at_ms: 0L,
    ttl_ms: 60000L,
    tags: ["halls"],
  }
  assert_true(cache.put(entry, snapshot, 0L) is Ok(_))
  assert_eq(cache.get("/halls", 1000L).unwrap(), None)
  // Fresh snapshot after the bump hits.
  let fresh = cache.snapshot(["halls"]).unwrap()
  assert_true(cache.put(entry, fresh, 0L) is Ok(_))
  let hit = cache.get("/halls", 1000L).unwrap().unwrap()
  assert_eq(hit.status, 200)
  assert_eq(hit.headers.get("content-type"), Some("text/html"))
  // Tracking more tags than the cap resets the epoch: all stale.
  assert_true(cache.bump_tag("other") is Ok(_))
  assert_true(cache.bump_tag("third") is Ok(_))
  assert_eq(cache.get("/halls", 1000L).unwrap(), None)
  // Unreadable entry is a miss and is removed, not an error.
  memory.restore_raw_page_cache("/broken", @json.Json::number(3))
  assert_eq(cache.get("/broken", 0L).unwrap(), None)
  assert_eq(cache.get("/broken", 0L).unwrap(), None)
}

///|
async test "SV-14 object list cursor pagination" {
  let memory = must_store()
  let objects : &ObjectStore = memory
  for key in ["img/c.png", "img/a.png", "img/b.png", "doc/a.txt"] {
    assert_true(objects.put(key, b"bytes", Some("image/png")) is Ok(_))
  }
  let seen : Array[String] = []
  let mut cursor : String? = None
  while true {
    let page = objects.list("img/", cursor, 2).unwrap()
    for key in page.keys {
      seen.push(key)
    }
    match page.next_cursor {
      Some(next) => cursor = Some(next)
      None => break
    }
  }
  assert_eq(seen, ["img/a.png", "img/b.png", "img/c.png"])
  match objects.put("../escape", b"x", None) {
    Err(StoreError::InvalidArgument(invalid)) =>
      assert_eq(invalid.argument, "key")
    _ => abort("expected InvalidArgument")
  }
  match objects.list("", None, 0) {
    Err(StoreError::InvalidArgument(invalid)) =>
      assert_eq(invalid.argument, "limit")
    _ => abort("expected InvalidArgument")
  }
}

///|
test "SV-16 atomicity requirement" {
  assert_true(
    require_atomicity(
      Atomicity::SingleProcess,
      Atomicity::Transactional,
      "password reset store",
    )
    is Err(_),
  )
  assert_true(
    require_atomicity(
      Atomicity::Transactional,
      Atomicity::Transactional,
      "password reset store",
    )
    is Ok(_),
  )
  assert_true(
    require_atomicity(
      Atomicity::SingleProcess,
      Atomicity::SingleProcess,
      "password reset store",
    )
    is Ok(_),
  )
}
