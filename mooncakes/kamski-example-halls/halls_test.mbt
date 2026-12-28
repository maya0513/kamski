///|
/// Conformance vectors RV-07..RV-09 from .local/spec/VECTORS.md,
/// including the one-request flow: login, CSRF, booking creation,
/// and the booking appearing in the caller's list.
///|
fn[T] must(result : Result[T, @validation.DeclarationError]) -> T {
  match result {
    Ok(value) => value
    Err(error) => abort(error.message())
  }
}

///|
fn str(value : String) -> @json.Json {
  @json.Json::string(value)
}

///|
fn obj(pairs : Array[(String, @json.Json)]) -> @json.Json {
  @validation.json_object(pairs)
}

fn test_secret() -> Bytes {
  @utf8.encode("example-halls-test-secret-0123456789")
}

///|
async fn make_app() -> HallsApp {
  must(
    halls_app(
      secret=test_secret(),
      password_iterations=Some(1),
    ),
  )
}

///|
fn request(
  method : @core.Method,
  path : String,
  body~ : @json.Json? = None,
  cookies~ : Array[String] = [],
  headers~ : Array[(String, String)] = [],
) -> @core.Request {
  let all_headers = headers.copy()
  let bytes = match body {
    Some(json) => {
      all_headers.push(("content-type", "application/json"))
      @utf8.encode(@backend.canonical_json(json))
    }
    None => b""
  }
  if !cookies.is_empty() {
    all_headers.push(("cookie", cookies.join("; ")))
  }
  must(
    @core.Request::new(
      method~,
      path~,
      headers=@core.Headers::new(all_headers),
      body=bytes,
    ),
  )
}

///|
fn context() -> @backend.DispatchContext {
  @backend.dispatch_context(
    now_ms=1000L,
    client_ip=Some("192.0.2.1"),
  )
}

///|
fn cookie_pairs(response : @core.Response) -> Array[String] {
  response.headers
    .get_all("set-cookie")
    .map(fn(cookie) {
      cookie.split(";").next().unwrap_or("").to_owned()
    })
    .filter(fn(pair) { !pair.has_suffix("=") })
}

///|
fn cookie_value(cookies : Array[String], name : String) -> String {
  for cookie in cookies {
    if cookie.has_prefix(name + "=") {
      return cookie[name.length() + 1:].to_owned()
    }
  }
  ""
}

///|
fn origin_headers() -> Array[(String, String)] {
  [("origin", "https://example.com"), ("host", "example.com")]
}

///|
async fn login(
  app : HallsApp,
  email : String,
  password : String,
) -> @core.Response {
  app.dispatch(
    request(
      @core.Method::Post,
      "/login",
      body=Some(obj([("email", str(email)), ("password", str(password))])),
      headers=origin_headers(),
    ),
    context(),
  )
}

///|
async test "RV-07 public list, unknown route, login, unauthenticated bookings" {
  let app = make_app()
  let halls = app.dispatch(
    request(@core.Method::Get, "/api/halls"),
    context(),
  )
  assert_eq(halls.status, 200)
  assert_true(halls.body_text().contains("Sakura Hall"))
  let missing = app.dispatch(
    request(@core.Method::Get, "/nowhere"),
    context(),
  )
  assert_eq(missing.status, 404)
  assert_true(missing.body_text().contains("not_found"))
  let failed = login(app, "ren@example.com", "wrong password")
  assert_eq(failed.status, 401)
  assert_true(failed.body_text().contains("invalid_credentials"))
  let unknown = login(app, "ghost@example.com", "correct horse")
  assert_eq(unknown.status, 401)
  assert_eq(unknown.body_text(), failed.body_text())
  let ok = login(app, "ren@example.com", "correct horse")
  assert_eq(ok.status, 200)
  let cookies = cookie_pairs(ok)
  assert_true(cookie_value(cookies, "kamski_session") != "")
  assert_true(cookie_value(cookies, "kamski_csrf") != "")
  let unauthenticated = app.dispatch(
    request(@core.Method::Get, "/api/bookings"),
    context(),
  )
  assert_eq(unauthenticated.status, 401)
  // The home page negotiates its title and carries middleware marks.
  let home = app.dispatch(
    request(
      @core.Method::Get,
      "/",
      headers=[("accept-language", "ja")],
    ),
    context(),
  )
  assert_eq(home.status, 200)
  assert_true(home.body_text().contains("地域のホール"))
  assert_eq(home.headers.get("x-example"), Some("halls"))
}

///|
async test "RV-08 login to CSRF booking creation to own list only" {
  let app = make_app()
  let ok = login(app, "ren@example.com", "correct horse")
  let cookies = cookie_pairs(ok)
  let csrf = cookie_value(cookies, "kamski_csrf")
  let booking_body = obj([
    ("hall_id", str("sakura")),
    ("date", str("2027-01-15")),
    ("slot", str("morning")),
  ])
  // Without the CSRF header the creation is refused.
  let refused = app.dispatch(
    request(
      @core.Method::Post,
      "/api/bookings",
      body=Some(booking_body),
      cookies~,
      headers=origin_headers(),
    ),
    context(),
  )
  assert_eq(refused.status, 403)
  assert_true(refused.body_text().contains("csrf_failed"))
  // With it, the booking is created.
  let headers = origin_headers()
  headers.push(("x-csrf-token", csrf))
  let created = app.dispatch(
    request(
      @core.Method::Post,
      "/api/bookings",
      body=Some(booking_body),
      cookies~,
      headers~,
    ),
    context(),
  )
  assert_eq(created.status, 201)
  assert_true(created.body_text().contains("booking-1"))
  // It appears in ren's list.
  let mine = app.dispatch(
    request(@core.Method::Get, "/api/bookings", cookies~),
    context(),
  )
  assert_eq(mine.status, 200)
  assert_true(mine.body_text().contains("booking-1"))
  // And not in sora's.
  let sora = login(app, "sora@example.com", "another password")
  let sora_cookies = cookie_pairs(sora)
  let theirs = app.dispatch(
    request(
      @core.Method::Get,
      "/api/bookings",
      cookies=sora_cookies,
    ),
    context(),
  )
  assert_eq(theirs.status, 200)
  assert_false(theirs.body_text().contains("booking-1"))
}

///|
async test "RV-09 declared errors, strip, bad body, logout, tampered cookie" {
  let app = make_app()
  let ok = login(app, "ren@example.com", "correct horse")
  let cookies = cookie_pairs(ok)
  let csrf = cookie_value(cookies, "kamski_csrf")
  let headers = origin_headers()
  headers.push(("x-csrf-token", csrf))
  let missing_hall = app.dispatch(
    request(
      @core.Method::Post,
      "/api/bookings",
      body=Some(obj([
        ("hall_id", str("ghost")),
        ("date", str("2027-01-15")),
        ("slot", str("morning")),
      ])),
      cookies~,
      headers~,
    ),
    context(),
  )
  assert_eq(missing_hall.status, 404)
  assert_true(missing_hall.body_text().contains("hall_not_found"))
  let created = app.dispatch(
    request(
      @core.Method::Post,
      "/api/bookings",
      body=Some(obj([
        ("hall_id", str("umi")),
        ("date", str("2027-01-15")),
        ("slot", str("evening")),
        ("undeclared", str("stripped")),
      ])),
      cookies~,
      headers~,
    ),
    context(),
  )
  assert_eq(created.status, 201)
  assert_false(created.body_text().contains("undeclared"))
  let conflict = app.dispatch(
    request(
      @core.Method::Post,
      "/api/bookings",
      body=Some(obj([
        ("hall_id", str("umi")),
        ("date", str("2027-01-15")),
        ("slot", str("evening")),
      ])),
      cookies~,
      headers~,
    ),
    context(),
  )
  assert_eq(conflict.status, 409)
  assert_true(conflict.body_text().contains("slot_taken"))
  // A malformed body is refused by kind.
  let bad = app.dispatch(
    must(
      @core.Request::new(
        method=@core.Method::Post,
        path="/api/bookings",
        headers=@core.Headers::new(
          headers + [
            ("content-type", "application/json"),
            ("cookie", cookies.join("; ")),
          ],
        ),
        body=@utf8.encode("{not json"),
      ),
    ),
    context(),
  )
  assert_eq(bad.status, 400)
  assert_true(bad.body_text().contains("invalid_json"))
  // Logout clears cookies and kills the session.
  let logout = app.dispatch(
    request(
      @core.Method::Post,
      "/logout",
      cookies~,
      headers~,
    ),
    context(),
  )
  assert_eq(logout.status, 200)
  let after = app.dispatch(
    request(@core.Method::Get, "/api/bookings", cookies~),
    context(),
  )
  assert_eq(after.status, 401)
  // A tampered session cookie is no session at all.
  let tampered = app.dispatch(
    request(
      @core.Method::Get,
      "/api/bookings",
      cookies=["kamski_session=forged.signature"],
    ),
    context(),
  )
  assert_eq(tampered.status, 401)
}
