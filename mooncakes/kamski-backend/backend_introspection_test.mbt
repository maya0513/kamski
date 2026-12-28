/// Conformance vectors BV-52..BV-56.

///|
test "BV-52 multi-process transport rejects process stores" {
  let store = must(@stores.MemoryStore::new())
  let rate : &@stores.RateLimitStore = store
  let limited = must(
    endpoint(
      method=@core.Method::Post,
      path="/limited",
      input=json_input(s_obj([])),
      output=NoContentOutput,
      auth=Public,
      status=204,
      rate_limits=[must(rate_limit(store=rate, limit=1, window_seconds=60L))],
      handler=_ => no_content_response(),
    ),
  )
  let rejected = Router::new(
    [limited],
    transport=transport_decl(processes=MultiProcess),
  )
  match rejected {
    Err(error) => {
      assert_true(error.cause.contains("process"))
      assert_true(error.location.contains("/limited"))
    }
    Ok(_) => fail("expected scope rejection")
  }
}

///|
async test "BV-53/BV-54 introspection and OpenAPI" {
  let store = must(@stores.MemoryStore::new())
  let idem_store : &@stores.IdempotencyStore = store
  let declared = must(
    endpoint(
      method=@core.Method::Post,
      path="/files/[...path]",
      input=json_input(
        s_obj([("name", s_str())]),
        params=Some(s_obj([("path", must(@validation.array_schema(s_str())))])),
      ),
      output=JsonOutput(s_obj([("ok", @validation.boolean_schema())])),
      auth=Public,
      errors=[declared_error(409, s_obj([("error", s_str())]))],
      idempotency=Some(
        must(
          idempotency(
            store=idem_store,
            principal=fn(_) { Ok("principal") },
            pending_ms=1000L,
            completed_ms=60000L,
            max_response_bytes=1024L,
          ),
        ),
      ),
      cors=Some(must(cors(origins=["https://app.example.com"]))),
      handler=_ => json_response(obj([("ok", @json.Json::boolean(true))])),
    ),
  )
  let declaration = declared.declaration()
  assert_eq(@validation.json_field(declaration, "method"), Some(str("POST")))
  let idem = @validation.json_field(declaration, "idempotency").unwrap()
  assert_eq(@validation.json_field(idem, "storeScope"), Some(str("process")))
  assert_true(!declaration.stringify().contains("principal\""))
  let router = must(Router::new([declared]))
  let document = router.openapi(title="example", version="1")
  let text = document.stringify()
  assert_true(text.contains("\"/files/{path}\""))
  assert_true(text.contains("x-kamski-rest"))
  assert_true(text.contains("x-kamski-idempotency"))
  assert_true(text.contains("x-kamski-cors"))
  assert_true(text.contains("idempotency_in_progress"))
  assert_true(text.contains("\"409\""))
  assert_true(text.contains("\"options\""))
}

///|
async test "BV-55 test client cookie jar" {
  let login = must(
    endpoint(
      method=@core.Method::Post,
      path="/login",
      input=no_input(),
      output=JsonOutput(s_obj([("ok", @validation.boolean_schema())])),
      auth=Public,
      handler=_ => {
        json_response(obj([("ok", @json.Json::boolean(true))]))
        .with_cookie("kamski_session=abc; Path=/; HttpOnly")
        .with_cookie("scoped=1; Path=/admin")
      },
    ),
  )
  let whoami = must(
    endpoint(
      method=@core.Method::Get,
      path="/whoami",
      input=no_input(),
      output=JsonOutput(s_obj([("cookie", s_str())])),
      auth=Public,
      handler=ctx => {
        json_response(
          obj([("cookie", str(ctx.request.headers.get("cookie").unwrap_or("")))]),
        )
      },
    ),
  )
  let logout = must(
    endpoint(
      method=@core.Method::Post,
      path="/logout",
      input=no_input(),
      output=NoContentOutput,
      auth=Public,
      status=204,
      handler=_ => {
        no_content_response().with_cookie("kamski_session=; Path=/; Max-Age=0")
      },
    ),
  )
  let router = must(Router::new([login, whoami, logout]))
  let client = test_client(router)
  ignore(client.request(method=@core.Method::Post, path="/login"))
  let seen = client.get("/whoami")
  assert_true(seen.body_text().contains("kamski_session=abc"))
  assert_true(!seen.body_text().contains("scoped=1"))
  ignore(client.request(method=@core.Method::Post, path="/logout"))
  let after = client.get("/whoami")
  assert_true(!after.body_text().contains("kamski_session"))
}

///|
async test "BV-56 requirement renewal cookie precedes handler cookie" {
  let instance = @core.Instance::new()
  let session = requirement_runner(
    @core.Requirement::new(name="session", provides=[
      @core.Capability::of("session", instance),
    ]),
    fn(_) {
      Ok(
        requirement_outcome(obj([("id", str("s1"))]), set_cookies=[
          "kamski_session=renewed; Path=/",
        ]),
      )
    },
  )
  let declared = must(
    endpoint(
      method=@core.Method::Post,
      path="/renew",
      input=json_input(s_obj([("name", s_str())])),
      output=JsonOutput(s_obj([("ok", @validation.boolean_schema())])),
      auth=Requirements([session]),
      handler=_ => {
        json_response(obj([("ok", @json.Json::boolean(true))])).with_cookie(
          "kamski_session=; Path=/; Max-Age=0",
        )
      },
    ),
  )
  let router = must(Router::new([declared]))
  let invalid = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/renew",
      headers=[("content-type", "application/json")],
      body=@utf8.encode("{\"name\":1}"),
    ),
  )
  assert_eq(invalid.status, 400)
  assert_eq(invalid.headers.get_all("set-cookie"), [
    "kamski_session=renewed; Path=/",
  ])
  let ok = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/renew",
      headers=[("content-type", "application/json")],
      body=@utf8.encode("{\"name\":\"ren\"}"),
    ),
  )
  assert_eq(ok.headers.get_all("set-cookie"), [
    "kamski_session=renewed; Path=/", "kamski_session=; Path=/; Max-Age=0",
  ])
}
