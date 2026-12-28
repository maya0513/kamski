/// OAuth vector AV-27 and the AV-24 callback rate-limit rule.

///|
fn query_param(url : String, name : String) -> String {
  let needle = name + "="
  match url.find(needle) {
    Some(at) => {
      let rest = url[at + needle.length():].to_owned()
      rest.split("&").next().unwrap_or("").to_owned()
    }
    None => ""
  }
}

///|
async test "AV-27 oauth authorize, callback success, mismatch, exchange failure" {
  let store = must(@stores.MemoryStore::new())
  let manager = make_manager(store)
  let provider = must(
    oauth_provider(
      name="example",
      authorization_url="https://provider.example/authorize",
      token_url="https://provider.example/token",
      client_id="client-1",
      client_secret=Some("secret-1"),
      scopes=["openid", "profile"],
    ),
  )
  let captured : Ref[Array[OAuthHttpRequest]] = { val: [], }
  let exchange_ok : Ref[Bool] = { val: true, }
  let flow = must(
    oauth_flow(
      provider~,
      manager~,
      state_store=store,
      site=site_origin(),
      http=fn(request) {
        captured.val.push(request)
        if exchange_ok.val {
          Ok({ status: 200, body: obj([("access_token", str("token-1"))]), })
        } else {
          Err("provider unreachable")
        }
      },
      identify=fn(body) {
        if json_string(@validation.json_field(body, "access_token")) ==
          Some("token-1") {
          Some(
            oauth_identity(
              user_id="u1",
              session_data=obj([("role", str("member"))]),
            ),
          )
        } else {
          None
        }
      },
    ),
  )
  assert_true(flow.callback_endpoint(rate_limits=[]) is Err(_))
  let router = must(
    @backend.Router::new([
      must(flow.authorize_endpoint()),
      must(
        flow.callback_endpoint(rate_limits=oauth_callback_rate_limits(store)),
      ),
    ]),
  )
  let authorize = router.dispatch(
    must(
      @core.Request::new(
        method=@core.Method::Get,
        path="/auth/login",
        query="",
        headers=@core.Headers::new([]),
        body=b"",
      ),
    ),
    @backend.dispatch_context(now_ms=0L),
  )
  assert_eq(authorize.status, 302)
  let location = authorize.headers.get("location").unwrap_or("")
  assert_true(location.contains("code_challenge_method=S256"))
  assert_true(location.contains("response_type=code"))
  let state = query_param(location, "state")
  assert_false(state.is_empty())
  let state_cookies = set_cookie_values(authorize)
  assert_eq(state_cookies.length(), 1)
  assert_true(state_cookies[0].contains("HttpOnly"))
  let callback = async fn(state : String, cookies : Array[String]) {
    router.dispatch(
      must(
        @core.Request::new(
          method=@core.Method::Get,
          path="/auth/callback",
          query="code=code-1&state=" + state,
          headers=@core.Headers::new([
            (
              "cookie",
              cookies
              .map(fn(c) { c.split(";").next().unwrap_or("").to_owned() })
              .join("; "),
            ),
          ]),
          body=b"",
        ),
      ),
      @backend.dispatch_context(now_ms=1000L, client_ip=Some("192.0.2.1")),
    )
  }
  // State mismatch: failure path, no session.
  let mismatch = callback("wrong-state", state_cookies)
  assert_eq(mismatch.status, 302)
  assert_eq(mismatch.headers.get("location"), Some("/login"))
  assert_false(
    set_cookie_values(mismatch).any(fn(c) { c.has_prefix("kamski_session=") }),
  )
  // Success: session issued, verifier matches the challenge.
  let success = callback(state, state_cookies)
  assert_eq(success.status, 302)
  assert_eq(success.headers.get("location"), Some("/"))
  assert_true(
    set_cookie_values(success).any(fn(c) { c.has_prefix("kamski_session=") }),
  )
  let verifier = query_param(captured.val[0].body, "code_verifier")
  let challenge = query_param(location, "code_challenge")
  assert_eq(
    @backend.base64url_encode(@backend.sha256(@utf8.encode(verifier))),
    challenge,
  )
  // State cannot replay.
  let replay = callback(state, state_cookies)
  assert_eq(replay.headers.get("location"), Some("/login"))
  // Exchange failure: failure path, no session.
  exchange_ok.val = false
  let authorize2 = router.dispatch(
    must(
      @core.Request::new(
        method=@core.Method::Get,
        path="/auth/login",
        query="",
        headers=@core.Headers::new([]),
        body=b"",
      ),
    ),
    @backend.dispatch_context(now_ms=2000L),
  )
  let state2 = query_param(
    authorize2.headers.get("location").unwrap_or(""),
    "state",
  )
  let failed = callback(state2, set_cookie_values(authorize2))
  assert_eq(failed.headers.get("location"), Some("/login"))
  assert_false(
    set_cookie_values(failed).any(fn(c) { c.has_prefix("kamski_session=") }),
  )
}

///|
test "oauth provider declaration rejects reserved params and unsafe urls" {
  assert_true(
    oauth_provider(
      name="x",
      authorization_url="https://provider.example/authorize",
      token_url="https://provider.example/token",
      client_id="c",
      extra_params=[("state", "fixed")],
    )
    is Err(_),
  )
  assert_true(
    oauth_provider(
      name="x",
      authorization_url="http://provider.example/authorize",
      token_url="https://provider.example/token",
      client_id="c",
    )
    is Err(_),
  )
  assert_true(
    oauth_provider(
      name="x",
      authorization_url="https://user:pass@provider.example/authorize",
      token_url="https://provider.example/token",
      client_id="c",
    )
    is Err(_),
  )
}
