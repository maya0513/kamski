/// Reset, change, and mail relay vectors AV-20..AV-26.

///|
fn site_origin() -> @core.SiteOrigin {
  must(@core.SiteOrigin::parse("https://example.com"))
}

///|
fn reset_router(
  store : @stores.MemoryStore,
  site : @core.SiteOrigin?,
  searched : Ref[Bool],
) -> @backend.Router {
  let hasher = test_hasher()
  let request_endpoint = must(
    reset_request_endpoint(
      store~,
      site~,
      find_account=fn(email) {
        searched.val = true
        if email == "ren@example.com" {
          Some(reset_account(user_id="u1", email="ren@example.com"))
        } else {
          None
        }
      },
      rate_limits=reset_request_rate_limits(store),
    ),
  )
  let confirm_endpoint = must(
    reset_confirm_endpoint(
      store~,
      hasher~,
      password_schema=must(password_policy_schema(min_length=8, max_length=128)),
      rate_limits=reset_confirm_rate_limits(store),
    ),
  )
  must(@backend.Router::new([request_endpoint, confirm_endpoint]))
}

///|
async fn dispatch_reset_request(
  router : @backend.Router,
  email : String,
  now_ms : Int64,
) -> @core.Response {
  router.dispatch(
    post_json_request("/password/reset", obj([("email", str(email))])),
    @backend.dispatch_context(now_ms~, client_ip=Some("192.0.2.1")),
  )
}

///|
async fn claim_mail_bodies(
  store : @stores.MemoryStore,
  now_ms : Int64,
) -> Array[String] {
  let mail : &@stores.MailOutboxStore = store
  let claimed = mail.claim_due(now_ms, "test", 60000L, 50).unwrap()
  claimed.map(fn(entry) { entry.body.unwrap_or("") })
}

///|
fn token_from_body(body : String) -> String {
  match body.find("token=") {
    Some(at) => body[at + 6:].to_owned()
    None => abort("no token in mail body: " + body)
  }
}

///|
async test "AV-20 reset request answers ok and mails only known accounts" {
  let store = must(@stores.MemoryStore::new())
  let searched : Ref[Bool] = { val: false, }
  let router = reset_router(store, Some(site_origin()), searched)
  for email in ["ren@example.com", "nobody@example.com", "not-an-email"] {
    let response = dispatch_reset_request(router, email, 1000L)
    assert_eq(response.status, 200)
    assert_true(response.body_text().contains("\"ok\":true"))
  }
  let bodies = claim_mail_bodies(store, 2000L)
  assert_eq(bodies.length(), 1)
  assert_true(
    bodies[0].contains("https://example.com/password/reset/confirm?token="),
  )
  // No site: rejected before any account lookup.
  let searched2 : Ref[Bool] = { val: false, }
  let no_site = reset_router(store, None, searched2)
  let rejected = dispatch_reset_request(no_site, "ren@example.com", 3000L)
  assert_eq(rejected.status, 500)
  assert_false(searched2.val)
}

///|
async test "AV-21 reset token is single-use, superseded, and expiring" {
  let store = must(@stores.MemoryStore::new())
  let searched : Ref[Bool] = { val: false, }
  let router = reset_router(store, Some(site_origin()), searched)
  ignore(dispatch_reset_request(router, "ren@example.com", 0L))
  let first = token_from_body(claim_mail_bodies(store, 0L)[0])
  // Reissue supersedes the first token.
  ignore(dispatch_reset_request(router, "ren@example.com", 1000L))
  let second = token_from_body(claim_mail_bodies(store, 1000L)[0])
  let confirm = async fn(token : String, now_ms : Int64) {
    router.dispatch(
      post_json_request(
        "/password/reset/confirm",
        obj([("token", str(token)), ("password", str("new-password"))]),
      ),
      @backend.dispatch_context(now_ms~, client_ip=Some("192.0.2.1")),
    )
  }
  let superseded = confirm(first, 2000L)
  assert_eq(superseded.status, 400)
  assert_true(superseded.body_text().contains("invalid_token"))
  let ok = confirm(second, 2000L)
  assert_eq(ok.status, 200)
  let reused = confirm(second, 3000L)
  assert_eq(reused.status, 400)
  assert_true(reused.body_text().contains("invalid_token"))
  // Expired token answers the same.
  ignore(dispatch_reset_request(router, "ren@example.com", 4000L))
  let third = token_from_body(claim_mail_bodies(store, 4000L)[0])
  let expired = confirm(third, 4000L + 3600000L)
  assert_eq(expired.status, 400)
  assert_true(expired.body_text().contains("invalid_token"))
}

///|
async test "AV-22 policy-violating password does not burn the token" {
  let store = must(@stores.MemoryStore::new())
  let searched : Ref[Bool] = { val: false, }
  let router = reset_router(store, Some(site_origin()), searched)
  ignore(dispatch_reset_request(router, "ren@example.com", 0L))
  let token = token_from_body(claim_mail_bodies(store, 0L)[0])
  let short = router.dispatch(
    post_json_request(
      "/password/reset/confirm",
      obj([("token", str(token)), ("password", str("short"))]),
    ),
    @backend.dispatch_context(now_ms=1000L, client_ip=Some("192.0.2.1")),
  )
  assert_eq(short.status, 400)
  assert_true(short.body_text().contains("validation_failed"))
  let retry = router.dispatch(
    post_json_request(
      "/password/reset/confirm",
      obj([("token", str(token)), ("password", str("long-enough"))]),
    ),
    @backend.dispatch_context(now_ms=2000L, client_ip=Some("192.0.2.1")),
  )
  assert_eq(retry.status, 200)
}

///|
async test "AV-23 password change: wrong current, changed underneath, epoch" {
  let store = must(@stores.MemoryStore::new())
  let hasher = test_hasher()
  let resets : &@stores.PasswordResetStore = store
  let changes : &@stores.PasswordChangeStore = store
  ignore(
    resets.put_credential({
      user_id: "u1",
      password_hash: Some(hasher.hash("old-password").unwrap()),
      epoch: 1L,
    }),
  )
  let manager = must(
    SessionManager::new(
      session_options(
        secret=secret_bytes(),
        epoch_check=Some(
          credential_epoch_check(current_epoch=user_id => {
            match changes.get_credential(user_id) {
              Ok(Some(record)) => Ok(Some(record.epoch))
              Ok(None) => Ok(None)
              Err(error) => Err(error.message())
            }
          }),
        ),
      ),
      store,
    ),
  )
  let endpoint = must(
    password_change_endpoint(
      manager~,
      store=changes,
      hasher~,
      password_schema=must(password_policy_schema(min_length=8, max_length=128)),
      verify_current=async fn(data, current) {
        let user_id = json_string(@validation.json_field(data, "user_id")).unwrap_or(
          "",
        )
        match changes.get_credential(user_id) {
          Ok(Some(record)) =>
            match record.password_hash {
              Some(stored) =>
                if hasher.verify(current, stored).unwrap_or(false) {
                  CurrentMatch(Some(stored))
                } else {
                  CurrentMismatch
                }
              None => CurrentMatch(None)
            }
          Ok(None) => CurrentMatch(None)
          Err(error) => @backend.raise_failure(error.message())
        }
      },
      rate_limits=password_change_rate_limits(store),
      on_changed=Some(fn(data, _epoch) { Some(data) }),
    ),
  )
  let router = must(@backend.Router::new([endpoint]))
  let data = obj([("user_id", str("u1")), ("epoch", @json.Json::number(1.0))])
  let current_session = manager.create(data, 0L).unwrap()
  let other_session = manager.create(data, 0L).unwrap()
  let change = async fn(current : String, grant : SessionGrant) {
    router.dispatch(
      post_json_request(
        "/password/change",
        obj([
          ("current_password", str(current)),
          ("password", str("new-password")),
        ]),
        cookies=grant.set_cookies,
        headers=[
          ("host", "example.com"),
          ("origin", "https://example.com"),
          ("x-csrf-token", grant.session.csrf_token),
        ],
      ),
      @backend.dispatch_context(now_ms=1000L),
    )
  }
  let wrong = change("not-the-password", current_session)
  assert_eq(wrong.status, 400)
  assert_true(wrong.body_text().contains("invalid_current_password"))
  let ok = change("old-password", current_session)
  assert_eq(ok.status, 200)
  let credential = changes.get_credential("u1").unwrap().unwrap()
  assert_eq(credential.epoch, 2L)
  // The other session dies by epoch; the current one was moved.
  let other_read = manager
    .read(request_with_cookies(other_session.set_cookies), 2000L)
    .unwrap()
  assert_true(other_read.session is None)
  let current_read = manager
    .read(request_with_cookies(current_session.set_cookies), 2000L)
    .unwrap()
  assert_true(current_read.session is Some(_))
  // A credential changed underneath answers like a wrong current:
  // the seam verifies against a stale hash the store no longer has.
  let stale_endpoint = must(
    password_change_endpoint(
      manager~,
      store=changes,
      hasher~,
      password_schema=must(password_policy_schema(min_length=8, max_length=128)),
      verify_current=fn(_, _) { CurrentMatch(Some("stale-hash")) },
      rate_limits=password_change_rate_limits(store),
    ),
  )
  let stale_router = must(@backend.Router::new([stale_endpoint]))
  let stale = stale_router.dispatch(
    post_json_request(
      "/password/change",
      obj([
        ("current_password", str("new-password")),
        ("password", str("third-password")),
      ]),
      cookies=current_session.set_cookies,
      headers=[
        ("host", "example.com"),
        ("origin", "https://example.com"),
        ("x-csrf-token", current_session.session.csrf_token),
      ],
    ),
    @backend.dispatch_context(now_ms=3000L),
  )
  assert_eq(stale.status, 400)
  assert_true(stale.body_text().contains("invalid_current_password"))
}

///|
test "AV-24 credential endpoints without a rate limit are declaration errors" {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(store)
  let hasher = test_hasher()
  assert_true(
    login_endpoint(manager~, hasher~, find_account=fn(_) { None }, rate_limits=[])
    is Err(_),
  )
  assert_true(
    reset_request_endpoint(
      store~,
      site=Some(site_origin()),
      find_account=fn(_) { None },
      rate_limits=[],
    )
    is Err(_),
  )
  assert_true(
    reset_confirm_endpoint(
      store~,
      hasher~,
      password_schema=must(password_policy_schema(min_length=8, max_length=128)),
      rate_limits=[],
    )
    is Err(_),
  )
  let changes : &@stores.PasswordChangeStore = store
  assert_true(
    password_change_endpoint(
      manager~,
      store=changes,
      hasher~,
      password_schema=must(password_policy_schema(min_length=8, max_length=128)),
      verify_current=fn(_, _) { CurrentMismatch },
      rate_limits=[],
    )
    is Err(_),
  )
}
