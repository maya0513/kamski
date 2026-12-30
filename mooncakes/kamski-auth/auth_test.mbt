/// Conformance vectors AV-01..AV-11 and AV-30 from
/// .local/spec/VECTORS.md.

///|
fn[T] must(result : Result[T, @validation.DeclarationError]) -> T {
  match result {
    Ok(value) => value
    Err(error) => abort(error.message())
  }
}

///|
fn obj(pairs : Array[(String, @json.Json)]) -> @json.Json {
  @validation.json_object(pairs)
}

///|
fn str(value : String) -> @json.Json {
  @json.Json::string(value)
}

///|
fn json_string(value : @json.Json?) -> String? {
  match value {
    Some(@json.Json::String(text)) => Some(text)
    _ => None
  }
}

///|
fn json_number(value : @json.Json?) -> Double? {
  match value {
    Some(@json.Json::Number(n, ..)) => Some(n)
    _ => None
  }
}

///|
fn merge_object(
  base : @json.Json,
  extra : Array[(String, @json.Json)],
) -> @json.Json {
  let fields : Map[String, @json.Json] = Map([])
  match base {
    @json.Json::Object(existing) =>
      for key, value in existing {
        fields[key] = value
      }
    _ => ()
  }
  for (key, value) in extra {
    fields[key] = value
  }
  @json.Json::object(fields)
}

///|
fn ok_schema() -> @validation.Schema {
  must(@validation.object_schema([("ok", @validation.boolean_schema())]))
}

///|
fn secret_bytes() -> Bytes {
  @utf8.encode("0123456789abcdef0123456789abcdef")
}

///|
fn make_manager(
  store : @stores.MemoryStore,
  ttl_ms~ : Int64? = None,
  sliding~ : Bool = false,
  absolute_cap_ms~ : Int64? = None,
) -> SessionManager {
  must(
    SessionManager::new(
      session_options(
        secret=secret_bytes(),
        ttl_ms~,
        sliding~,
        absolute_cap_ms~,
      ),
      store,
    ),
  )
}

///|
fn request_with_cookies(
  cookies : Array[String],
  path~ : String = "/",
) -> @core.Request {
  let pairs = cookies.map(fn(cookie) {
    cookie.split(";").next().unwrap_or("").to_owned()
  })
  must(
    @core.Request::new(
      method=@core.Method::Get,
      path~,
      query="",
      headers=@core.Headers::new([("cookie", pairs.join("; "))]),
      body=b"",
    ),
  )
}

///|
fn cookie_header_value(cookie : String) -> String {
  let pair = cookie.split(";").next().unwrap_or("").to_owned()
  match pair.find("=") {
    Some(at) => pair[at + 1:].to_owned()
    None => ""
  }
}

///|
test "AV-01 a 31 byte secret is a declaration error naming 32 bytes" {
  let store = must(@stores.MemoryStore::new())
  let result = SessionManager::new(
    session_options(secret=@utf8.encode("0123456789abcdef0123456789abcde")),
    store,
  )
  match result {
    Ok(_) => abort("weak secret accepted")
    Err(error) => assert_true(error.message().contains("32 bytes"))
  }
}

///|
async test "AV-02 default session and csrf cookies" {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(store)
  let grant = manager.create(obj([("user_id", str("u1"))]), 1000L).unwrap()
  assert_eq(grant.set_cookies.length(), 2)
  let session_cookie = grant.set_cookies[0]
  assert_true(session_cookie.has_prefix("kamski_session="))
  assert_true(session_cookie.contains("Path=/"))
  assert_true(session_cookie.contains("HttpOnly"))
  assert_true(session_cookie.contains("SameSite=Lax"))
  assert_true(session_cookie.contains("Secure"))
  assert_false(session_cookie.contains("Max-Age"))
  let csrf_cookie = grant.set_cookies[1]
  assert_true(csrf_cookie.has_prefix("kamski_csrf="))
  assert_false(csrf_cookie.contains("HttpOnly"))
  let read = manager
    .read(request_with_cookies(grant.set_cookies), 2000L)
    .unwrap()
  assert_true(read.session is Some(_))
}

///|
async test "AV-03 ttl, strict, insecure, renamed cookies" {
  let store = must(@stores.MemoryStore::new())
  let manager = must(
    SessionManager::new(
      session_options(
        secret=secret_bytes(),
        cookie_name="sid",
        csrf_cookie_name="csrf",
        same_site=@backend.SameSite::Strict,
        secure=false,
        ttl_ms=Some(3600000L),
      ),
      store,
    ),
  )
  let grant = manager.create(obj([]), 0L).unwrap()
  assert_true(grant.set_cookies[0].has_prefix("sid="))
  assert_true(grant.set_cookies[0].contains("Max-Age=3600"))
  assert_true(grant.set_cookies[0].contains("SameSite=Strict"))
  assert_false(grant.set_cookies[0].contains("Secure"))
  assert_true(grant.set_cookies[1].has_prefix("csrf="))
}

///|
async test "AV-04 tampered, shortened, duplicated, unknown cookies" {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(store)
  let grant = manager.create(obj([]), 0L).unwrap()
  let value = cookie_header_value(grant.set_cookies[0])
  let tampered = value[0:value.length() - 1].to_owned() +
    (if value.has_suffix("A") { "B" } else { "A" })
  for
    bad in [
      tampered,
      value[0:20].to_owned(),
      "not-a-uuid.signature",
      "123e4567-e89b-42d3-a456-426614174000." +
      value.split(".").collect()[1].to_owned(),
    ] {
    let read = manager
      .read(request_with_cookies(["kamski_session=" + bad]), 1000L)
      .unwrap()
    assert_true(read.session is None)
  }
  let duplicated = manager
    .read(
      request_with_cookies([
        "kamski_session=" + value,
        "kamski_session=" + value,
      ]),
      1000L,
    )
    .unwrap()
  assert_true(duplicated.session is None)
}

///|
async test "AV-05 update, destroy, destroy again" {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(store)
  let grant = manager.create(obj([("role", str("member"))]), 0L).unwrap()
  assert_true(
    manager
    .update(grant.session.id, obj([("role", str("admin"))]), 1000L)
    .unwrap(),
  )
  let read = manager
    .read(request_with_cookies(grant.set_cookies), 2000L)
    .unwrap()
  let data = read.session.unwrap().data
  assert_eq(json_string(@validation.json_field(data, "role")), Some("admin"))
  let clearing = manager
    .destroy(request_with_cookies(grant.set_cookies), 3000L)
    .unwrap()
  assert_eq(clearing.length(), 2)
  assert_true(clearing[0].contains("Max-Age=0"))
  let after = manager
    .read(request_with_cookies(grant.set_cookies), 4000L)
    .unwrap()
  assert_true(after.session is None)
  let again = manager
    .destroy(request_with_cookies(grant.set_cookies), 5000L)
    .unwrap()
  assert_eq(again.length(), 2)
}

///|
async test "AV-06 sliding renewal, expiry, absolute cap" {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(
    store,
    ttl_ms=Some(10000L),
    sliding=true,
    absolute_cap_ms=Some(25000L),
  )
  let grant = manager.create(obj([]), 0L).unwrap()
  let early = manager
    .read(request_with_cookies(grant.set_cookies), 4000L)
    .unwrap()
  assert_eq(early.session.unwrap().expires_at_ms, 10000L)
  assert_true(early.set_cookies.is_empty())
  let halfway = manager
    .read(request_with_cookies(grant.set_cookies), 5000L)
    .unwrap()
  assert_eq(halfway.session.unwrap().expires_at_ms, 10000L)
  assert_true(halfway.set_cookies.is_empty())
  // Past half the ttl: renewal extends, id and csrf stay.
  let renewed = manager
    .read(request_with_cookies(grant.set_cookies), 6000L)
    .unwrap()
  let session = renewed.session.unwrap()
  assert_eq(session.id, grant.session.id)
  assert_eq(session.csrf_token, grant.session.csrf_token)
  assert_eq(session.expires_at_ms, 16000L)
  assert_false(renewed.set_cookies.is_empty())
  // Renewal is clipped by the cap.
  ignore(manager.read(request_with_cookies(grant.set_cookies), 14000L))
  let clipped = manager
    .read(request_with_cookies(grant.set_cookies), 20000L)
    .unwrap()
  assert_eq(clipped.session.unwrap().expires_at_ms, 25000L)
  // At the cap the session ends and does not resurrect.
  let capped = manager
    .read(request_with_cookies(grant.set_cookies), 25000L)
    .unwrap()
  assert_true(capped.session is None)
  let later = manager
    .read(request_with_cookies(grant.set_cookies), 26000L)
    .unwrap()
  assert_true(later.session is None)
  let capped_ttl = make_manager(
    store,
    ttl_ms=Some(10000L),
    sliding=true,
    absolute_cap_ms=Some(10000L),
  )
  let capped_grant = capped_ttl.create(obj([]), 0L).unwrap()
  let at_cap_ttl = capped_ttl
    .read(request_with_cookies(capped_grant.set_cookies), 6000L)
    .unwrap()
  assert_eq(at_cap_ttl.session.unwrap().expires_at_ms, 10000L)
  assert_true(at_cap_ttl.set_cookies.is_empty())
  // Plain expiry without sliding.
  let plain = make_manager(store, ttl_ms=Some(5000L))
  let short = plain.create(obj([]), 0L).unwrap()
  let expired = plain
    .read(request_with_cookies(short.set_cookies), 5000L)
    .unwrap()
  assert_true(expired.session is None)
}

///|
async test "absolute cap ends a session whose record expiry is later" {
  // The cap lives in the auth wrapper, outside the store contract:
  // a record written by another writer can carry an expiry past
  // the cap, and the read pipeline still ends it at the cap.
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(
    store,
    ttl_ms=Some(10000L),
    absolute_cap_ms=Some(10000L),
  )
  let grant = manager.create(obj([]), 0L).unwrap()
  let seeded = @stores.SessionStore::update_if_present(
    store,
    grant.session.id,
    obj([
      ("data", obj([])),
      ("created_at_ms", @json.Json::number(0.0)),
      ("cap_expires_at_ms", @json.Json::number(10000.0)),
    ]),
    99999L,
    0L,
  )
  assert_true(seeded.unwrap())
  let before = manager
    .read(request_with_cookies(grant.set_cookies), 9999L)
    .unwrap()
  assert_true(before.session is Some(_))
  let capped = manager
    .read(request_with_cookies(grant.set_cookies), 10000L)
    .unwrap()
  assert_true(capped.session is None)
  assert_eq(
    @stores.SessionStore::read(store, grant.session.id, 10000L).unwrap(),
    None,
  )
}

///|
async test "AV-07 rotation keeps cap origin, secret rotation reissues" {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(
    store,
    ttl_ms=Some(10000L),
    absolute_cap_ms=Some(20000L),
  )
  let grant = manager.create(obj([("user_id", str("u1"))]), 0L).unwrap()
  let rotated = manager
    .rotate(request_with_cookies(grant.set_cookies), 5000L)
    .unwrap()
    .unwrap()
  assert_true(rotated.session.id != grant.session.id)
  assert_eq(rotated.session.created_at_ms, 0L)
  let old = manager
    .read(request_with_cookies(grant.set_cookies), 6000L)
    .unwrap()
  assert_true(old.session is None)
  // Cap origin survives: at 20000 the rotated session ends.
  let capped = manager
    .read(request_with_cookies(rotated.set_cookies), 20000L)
    .unwrap()
  assert_true(capped.session is None)
  // Secret rotation: old cookie verifies, new cookies issue.
  let old_manager = make_manager(store)
  let issued = old_manager.create(obj([]), 0L).unwrap()
  let new_secret = @utf8.encode("fedcba9876543210fedcba9876543210")
  let new_manager = must(
    SessionManager::new(
      session_options(secret=new_secret, previous_secrets=[secret_bytes()]),
      store,
    ),
  )
  let read = new_manager
    .read(request_with_cookies(issued.set_cookies), 1000L)
    .unwrap()
  assert_true(read.session is Some(_))
  assert_false(read.set_cookies.is_empty())
  let reread = new_manager
    .read(request_with_cookies(read.set_cookies), 2000L)
    .unwrap()
  assert_true(reread.session is Some(_))
  assert_true(reread.set_cookies.is_empty())
}
