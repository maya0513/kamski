/// Login, logout, and password vectors AV-12..AV-19.

///|
fn test_hasher() -> PasswordHasher {
  // One iteration keeps the vectors fast; declaration rules are
  // tested separately in AV-19.
  must(password_hasher(iterations=Some(1)))
}

///|
async fn login_router() -> (
  @backend.Router,
  SessionManager,
  @stores.MemoryStore,
) {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(store)
  let hasher = test_hasher()
  let stored = hasher.hash("correct horse").unwrap()
  let endpoint = must(
    login_endpoint(
      manager~,
      hasher~,
      find_account=fn(email) {
        if email == "ren@example.com" {
          Some(
            login_account(
              user_id="u1",
              password_hash=Some(stored),
              session_data=obj([("role", str("member"))]),
              epoch=3L,
            ),
          )
        } else {
          None
        }
      },
      rate_limits=login_rate_limits(store),
    ),
  )
  (must(@backend.Router::new([endpoint])), manager, store)
}

///|
fn post_json_request(
  path : String,
  body : @json.Json,
  cookies~ : Array[String] = [],
  headers~ : Array[(String, String)] = [],
) -> @core.Request {
  let all_headers = headers.copy()
  all_headers.push(("content-type", "application/json"))
  if !cookies.is_empty() {
    let pairs = cookies.map(fn(cookie) {
      cookie.split(";").next().unwrap_or("").to_owned()
    })
    all_headers.push(("cookie", pairs.join("; ")))
  }
  must(
    @core.Request::new(
      method=@core.Method::Post,
      path~,
      query="",
      headers=@core.Headers::new(all_headers),
      body=@utf8.encode(@backend.canonical_json(body)),
    ),
  )
}

///|
fn set_cookie_values(response : @core.Response) -> Array[String] {
  response.headers.get_all("set-cookie")
}

///|
async test "AV-12 login destroys the presented session and issues a new one" {
  let (router, manager, _) = login_router()
  let existing = manager.create(obj([("user_id", str("old"))]), 0L).unwrap()
  let response = router.dispatch(
    post_json_request(
      "/login",
      obj([
        ("email", str("Ren@Example.com")),
        ("password", str("correct horse")),
      ]),
      cookies=existing.set_cookies,
    ),
    @backend.dispatch_context(now_ms=1000L, client_ip=Some("192.0.2.1")),
  )
  assert_eq(response.status, 200)
  let cookies = set_cookie_values(response)
  assert_eq(cookies.length(), 2)
  let old_read = manager
    .read(request_with_cookies(existing.set_cookies), 2000L)
    .unwrap()
  assert_true(old_read.session is None)
  let new_read = manager.read(request_with_cookies(cookies), 2000L).unwrap()
  let data = new_read.session.unwrap().data
  assert_eq(json_string(@validation.json_field(data, "user_id")), Some("u1"))
  assert_eq(json_number(@validation.json_field(data, "epoch")), Some(3.0))
}

///|
async test "AV-13 wrong password and unknown email answer identically" {
  let (router, _, _) = login_router()
  let wrong = router.dispatch(
    post_json_request(
      "/login",
      obj([("email", str("ren@example.com")), ("password", str("wrong"))]),
    ),
    @backend.dispatch_context(now_ms=1000L, client_ip=Some("192.0.2.1")),
  )
  let unknown = router.dispatch(
    post_json_request(
      "/login",
      obj([("email", str("nobody@example.com")), ("password", str("wrong"))]),
    ),
    @backend.dispatch_context(now_ms=1000L, client_ip=Some("192.0.2.1")),
  )
  assert_eq(wrong.status, 401)
  assert_eq(unknown.status, 401)
  assert_eq(wrong.body_text(), unknown.body_text())
  assert_true(wrong.body_text().contains("invalid_credentials"))
  assert_true(set_cookie_values(wrong).is_empty())
  // Malformed email is a validation error, distinct by declaration.
  let malformed = router.dispatch(
    post_json_request(
      "/login",
      obj([("email", str("not-an-email")), ("password", str("wrong"))]),
    ),
    @backend.dispatch_context(now_ms=1000L, client_ip=Some("192.0.2.1")),
  )
  assert_eq(malformed.status, 400)
}

///|
async test "AV-14 logout hook failure still destroys the session" {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(store)
  let endpoint = must(
    logout_endpoint(
      manager~,
      on_logout=Some(_ => @backend.raise_failure("hook down")),
    ),
  )
  let router = must(@backend.Router::new([endpoint]))
  let grant = manager.create(obj([("user_id", str("u1"))]), 0L).unwrap()
  let response = router.dispatch(
    must(
      @core.Request::new(
        method=@core.Method::Post,
        path="/logout",
        query="",
        headers=@core.Headers::new([
          (
            "cookie",
            grant.set_cookies
            .map(fn(c) { c.split(";").next().unwrap_or("").to_owned() })
            .join("; "),
          ),
          ("host", "example.com"),
          ("origin", "https://example.com"),
          ("x-csrf-token", grant.session.csrf_token),
        ]),
        body=b"",
      ),
    ),
    @backend.dispatch_context(now_ms=1000L),
  )
  assert_eq(response.status, 200)
  assert_eq(set_cookie_values(response).length(), 2)
  let read = manager
    .read(request_with_cookies(grant.set_cookies), 2000L)
    .unwrap()
  assert_true(read.session is None)
}

///|
test "AV-15 return paths stay same-origin" {
  assert_eq(safe_return_path("//evil.example", "/home"), "/home")
  assert_eq(safe_return_path("https://evil.example", "/home"), "/home")
  assert_eq(safe_return_path("/\\evil.example", "/home"), "/home")
  assert_eq(safe_return_path("/dashboard?x=1", "/home"), "/dashboard?x=1")
  assert_eq(
    sign_in_path("/login", Some("//evil.example"), "/home"),
    "/login?next=%2Fhome",
  )
  assert_eq(
    sign_in_path("/login", Some("/dashboard"), "/home"),
    "/login?next=%2Fdashboard",
  )
}

///|
async test "AV-16 RFC 7914 PBKDF2-HMAC-SHA256 vector" {
  // P="password", S="salt", c=1, dkLen=64 (RFC 7914 section 11).
  let derived = @backend.pbkdf2_sha256(
    @utf8.encode("password"),
    @utf8.encode("salt"),
    1,
    64,
  )
  assert_eq(
    @hex.encode(derived[:]),
    "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b" +
    "4dbf3a2f3dad3377264bb7b8e8330d4efc7451418617dabef683735361cdc18c",
  )
}

///|
async test "AV-17 hash, verify, fresh salt, old and stronger parameters" {
  let hasher = must(password_hasher(iterations=Some(100)))
  let first = hasher.hash("hunter2").unwrap()
  let second = hasher.hash("hunter2").unwrap()
  assert_true(first != second)
  assert_true(hasher.verify("hunter2", first).unwrap())
  assert_false(hasher.verify("hunter3", first).unwrap())
  assert_false(hasher.needs_rehash(first))
  let old = must(password_hasher(iterations=Some(10))).hash("hunter2").unwrap()
  assert_true(hasher.verify("hunter2", old).unwrap())
  assert_true(hasher.needs_rehash(old))
  let stronger = must(password_hasher(iterations=Some(1000)))
    .hash("hunter2")
    .unwrap()
  assert_false(hasher.needs_rehash(stronger))
}

///|
async test "AV-18 malformed stored value and dummy verify are false" {
  let hasher = test_hasher()
  for stored in ["", "garbage", "pbkdf2-sha256$x$y$z", "bcrypt$10$abc"] {
    assert_false(hasher.verify("hunter2", stored).unwrap())
    assert_true(hasher.needs_rehash(stored))
  }
  assert_false(hasher.verify_dummy("hunter2"))
}

///|
test "AV-19 hasher transport declaration rules" {
  assert_true(
    password_hasher(transport=Some(WorkersTransport), iterations=Some(100001))
    is Err(_),
  )
  assert_true(password_hasher(iterations=Some(600000)) is Err(_))
  assert_true(
    password_hasher(transport=Some(NodeTransport), iterations=Some(600000))
    is Ok(_),
  )
  assert_eq(
    must(password_hasher(transport=Some(WorkersTransport))).iterations(),
    100000,
  )
  assert_eq(
    must(password_hasher(transport=Some(NodeTransport))).iterations(),
    600000,
  )
}

///|
async test "AV-19 workers verify of an over-cap stored hash names the cap" {
  let stored = "pbkdf2-sha256$600000$" +
    @base64.encode(@utf8.encode("0123456789abcdef")[:]) +
    "$" +
    @base64.encode(@utf8.encode("0123456789abcdef0123456789abcdef")[:])
  let workers = must(password_hasher(transport=Some(WorkersTransport)))
  match workers.verify("hunter2", stored) {
    Ok(_) => abort("over-cap verify accepted")
    Err(failure) => {
      assert_true(failure.message().contains("100000"))
      assert_true(failure.message().contains("workers"))
    }
  }
  assert_true(workers.needs_rehash(stored))
}
