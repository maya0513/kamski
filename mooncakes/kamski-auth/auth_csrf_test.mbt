///|
/// Version, store failure, CSRF, role, and deferred vectors
/// AV-08..AV-11 and AV-30.
async test "AV-08 version refresh, null refresh, no refresh" {
  let store = must(@stores.MemoryStore::new())
  let version : VersionDecl = {
    of: fn(data) {
      @validation.json_field(data, "v").unwrap_or(@json.Json::number(0.0))
    },
    current: fn(_, _) { @json.Json::number(2.0) },
    refresh: Some(fn(data, _) {
      if json_string(@validation.json_field(data, "mode")) == Some("revoke") {
        None
      } else {
        Some(merge_object(data, [("v", @json.Json::number(2.0))]))
      }
    }),
  }
  let manager = must(
    SessionManager::new(
      session_options(secret=secret_bytes(), version=Some(version)),
      store,
    ),
  )
  let stale = manager.create(obj([("v", @json.Json::number(1.0))]), 0L).unwrap()
  let refreshed = manager
    .read(request_with_cookies(stale.set_cookies), 1000L)
    .unwrap()
  let data = refreshed.session.unwrap().data
  assert_eq(json_number(@validation.json_field(data, "v")), Some(2.0))
  assert_eq(
    refreshed.session.unwrap().expires_at_ms,
    stale.session.expires_at_ms,
  )
  let revoked = manager
    .create(obj([("v", @json.Json::number(1.0)), ("mode", str("revoke"))]), 0L)
    .unwrap()
  let gone = manager
    .read(request_with_cookies(revoked.set_cookies), 1000L)
    .unwrap()
  assert_true(gone.session is None)
  // Without refresh, stale data lazy-revokes.
  let no_refresh : VersionDecl = {
    of: version.of,
    current: version.current,
    refresh: None,
  }
  let strict = must(
    SessionManager::new(
      session_options(secret=secret_bytes(), version=Some(no_refresh)),
      store,
    ),
  )
  let lazy = strict.create(obj([("v", @json.Json::number(1.0))]), 0L).unwrap()
  let revoked_read = strict
    .read(request_with_cookies(lazy.set_cookies), 1000L)
    .unwrap()
  assert_true(revoked_read.session is None)
}

///|
struct FailingSessionStore {}

///|
impl @stores.SessionStore for FailingSessionStore with fn scope(_self) {
  @stores.Scope::Process
}

///|
impl @stores.SessionStore for FailingSessionStore with fn create(_self, _record) {
  Err(@stores.StoreError::Unavailable("session store down"))
}

///|
impl @stores.SessionStore for FailingSessionStore with fn read(_self, _id, _now) {
  Err(@stores.StoreError::Unavailable("session store down"))
}

///|
impl @stores.SessionStore for FailingSessionStore with fn update_if_present(
  _self,
  _id,
  _data,
  _expires,
  _now,
) {
  Err(@stores.StoreError::Unavailable("session store down"))
}

///|
impl @stores.SessionStore for FailingSessionStore with fn delete(_self, _id) {
  Err(@stores.StoreError::Unavailable("session store down"))
}

///|
async test "AV-09 store failure issues no cookie and is not a 401" {
  let failing = FailingSessionStore::{ }
  let manager = must(
    SessionManager::new(session_options(secret=secret_bytes()), failing),
  )
  assert_true(manager.create(obj([]), 0L) is Err(_))
  let endpoint = must(
    @backend.endpoint(
      method=@core.Method::Get,
      path="/me",
      input=@backend.no_input(),
      output=@backend.OutputDecl::JsonOutput(ok_schema()),
      auth=@backend.AuthDecl::Requirements([session_requirement(manager)]),
      handler=fn(_) {
        @backend.json_response(obj([("ok", @json.Json::boolean(true))]))
      },
    ),
  )
  let router = must(@backend.Router::new([endpoint]))
  // A well-signed cookie reaches the store and fails there.
  let store = must(@stores.MemoryStore::new())
  let healthy = make_manager(store)
  let grant = healthy.create(obj([]), 0L).unwrap()
  let response = router.dispatch(
    request_with_cookies(grant.set_cookies, path="/me"),
    @backend.dispatch_context(now_ms=1000L),
  )
  assert_eq(response.status, 500)
}

///|
async fn csrf_router() -> (@backend.Router, Array[String], String) {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(store)
  let grant = manager.create(obj([("user_id", str("u1"))]), 0L).unwrap()
  let endpoint = must(
    @backend.endpoint(
      method=@core.Method::Post,
      path="/act",
      input=@backend.no_input(),
      output=@backend.OutputDecl::JsonOutput(ok_schema()),
      auth=@backend.AuthDecl::Requirements(logout_requirements(manager)),
      handler=fn(_) {
        @backend.json_response(obj([("ok", @json.Json::boolean(true))]))
      },
    ),
  )
  (
    must(@backend.Router::new([endpoint])),
    grant.set_cookies,
    grant.session.csrf_token,
  )
}

///|
fn csrf_request(
  cookies : Array[String],
  token : String?,
  origins : Array[String],
  host : String,
) -> @core.Request {
  let pairs = cookies.map(fn(cookie) {
    cookie.split(";").next().unwrap_or("").to_owned()
  })
  let headers : Array[(String, String)] = [
    ("cookie", pairs.join("; ")),
    ("host", host),
  ]
  match token {
    Some(token) => headers.push(("x-csrf-token", token))
    None => ()
  }
  for origin in origins {
    headers.push(("origin", origin))
  }
  must(
    @core.Request::new(
      method=@core.Method::Post,
      path="/act",
      query="",
      headers=@core.Headers::new(headers),
      body=b"",
    ),
  )
}

///|
async test "AV-10 csrf token and origin failures are 403 csrf_failed" {
  let (router, cookies, token) = csrf_router()
  let cases = [
    csrf_request(cookies, Some("wrong"), ["https://example.com"], "example.com"),
    csrf_request(cookies, None, ["https://example.com"], "example.com"),
    csrf_request(cookies, Some(token), [], "example.com"),
    csrf_request(
      cookies,
      Some(token),
      ["https://example.com", "https://example.com"],
      "example.com",
    ),
    csrf_request(
      cookies,
      Some(token),
      ["https://sub.example.com"],
      "example.com",
    ),
    csrf_request(
      cookies,
      Some(token),
      ["https://example.com:8443"],
      "example.com",
    ),
    csrf_request(cookies, Some(token), ["http://example.com"], "example.com"),
  ]
  for request in cases {
    let response = router.dispatch(
      request,
      @backend.dispatch_context(now_ms=1000L),
    )
    assert_eq(response.status, 403)
    assert_true(response.body_text().contains("csrf_failed"))
  }
}

///|
async test "AV-11 csrf origin host case, trailing dot, default port pass" {
  let (router, cookies, token) = csrf_router()
  for
    (origin, host) in [
      ("https://EXAMPLE.com", "example.com"),
      ("https://example.com.", "example.com"),
      ("https://example.com:443", "example.com"),
      ("https://example.com", "example.com:443"),
    ] {
    let response = router.dispatch(
      csrf_request(cookies, Some(token), [origin], host),
      @backend.dispatch_context(now_ms=1000L),
    )
    assert_eq(response.status, 200)
  }
}

///|
async test "AV-30 deferred manager: declare, 500 before bind, rebind rules" {
  let manager = must(
    SessionManager::deferred(
      session_options(secret=secret_bytes()),
      @stores.Scope::Process,
    ),
  )
  let endpoint = must(
    @backend.endpoint(
      method=@core.Method::Get,
      path="/me",
      input=@backend.no_input(),
      output=@backend.OutputDecl::JsonOutput(ok_schema()),
      auth=@backend.AuthDecl::Requirements([session_requirement(manager)]),
      handler=fn(_) {
        @backend.json_response(obj([("ok", @json.Json::boolean(true))]))
      },
    ),
  )
  let router = must(@backend.Router::new([endpoint]))
  let store = must(@stores.MemoryStore::new())
  let healthy = make_manager(store)
  let grant = healthy.create(obj([]), 0L).unwrap()
  let before = router.dispatch(
    request_with_cookies(grant.set_cookies, path="/me"),
    @backend.dispatch_context(now_ms=1000L),
  )
  assert_eq(before.status, 500)
  assert_true(manager.bind(store) is Ok(_))
  assert_true(manager.bind(store) is Ok(_))
  let other = must(@stores.MemoryStore::new())
  assert_true(manager.bind(other) is Err(_))
  let after = router.dispatch(
    request_with_cookies(grant.set_cookies, path="/me"),
    @backend.dispatch_context(now_ms=1000L),
  )
  assert_eq(after.status, 200)
  // Scope mismatch is a declaration error.
  let shared = must(
    SessionManager::deferred(
      session_options(secret=secret_bytes()),
      @stores.Scope::Shared,
    ),
  )
  assert_true(shared.bind(store) is Err(_))
}

///|
async test "role requirement orders roles and binds to the manager" {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(store)
  let admin = must(
    role_requirement(manager, roles=["member", "admin"], required="admin"),
  )
  let endpoint = must(
    @backend.endpoint(
      method=@core.Method::Get,
      path="/admin",
      input=@backend.no_input(),
      output=@backend.OutputDecl::JsonOutput(ok_schema()),
      auth=@backend.AuthDecl::Requirements([session_requirement(manager), admin]),
      handler=fn(_) {
        @backend.json_response(obj([("ok", @json.Json::boolean(true))]))
      },
    ),
  )
  let router = must(@backend.Router::new([endpoint]))
  let member = manager.create(obj([("role", str("member"))]), 0L).unwrap()
  let denied = router.dispatch(
    request_with_cookies(member.set_cookies, path="/admin"),
    @backend.dispatch_context(now_ms=1000L),
  )
  assert_eq(denied.status, 403)
  let chief = manager.create(obj([("role", str("admin"))]), 0L).unwrap()
  let allowed = router.dispatch(
    request_with_cookies(chief.set_cookies, path="/admin"),
    @backend.dispatch_context(now_ms=1000L),
  )
  assert_eq(allowed.status, 200)
  // CSRF wired to another manager's session fails at declaration.
  let other = make_manager(store)
  let mismatched = @backend.endpoint(
    method=@core.Method::Post,
    path="/act",
    input=@backend.no_input(),
    output=@backend.OutputDecl::JsonOutput(ok_schema()),
    auth=@backend.AuthDecl::Requirements([
      session_requirement(manager),
      csrf_requirement(other),
    ]),
    handler=fn(_) {
      @backend.json_response(obj([("ok", @json.Json::boolean(true))]))
    },
  )
  assert_true(mismatched is Err(_))
}
