///|
/// Conformance vectors BV-31..BV-36: CORS and output kinds.
fn cors_router(counter : Ref[Int32]) -> Router {
  let declared = must(
    endpoint(
      method=@core.Method::Post,
      path="/data",
      input=json_input(
        s_obj([("name", s_str())]),
        headers=Some(s_obj([("x-custom", s_str())])),
      ),
      output=JsonOutput(s_obj([("ok", @validation.boolean_schema())])),
      auth=Public,
      response_headers=[header_decl("x-total", s_str(), required=false)],
      cors=Some(
        must(
          cors(
            origins=["https://app.example.com"],
            credentials=true,
            expose_headers=["x-total"],
            max_age_seconds=600L,
          ),
        ),
      ),
      handler=_ => {
        counter.val += 1
        json_response(obj([("ok", @json.Json::boolean(true))])).with_header(
          "x-total", "3",
        )
      },
    ),
  )
  must(Router::new([declared]))
}

///|
async test "BV-31 preflight answers from the declaration" {
  let counter : Ref[Int32] = { val: 0, }
  let router = cors_router(counter)
  let allowed = dispatch_at(
    router,
    make_request(@core.Method::Options, "/data", headers=[
      ("origin", "https://app.example.com"),
      ("access-control-request-method", "POST"),
      ("access-control-request-headers", "x-custom, content-type"),
    ]),
  )
  assert_eq(allowed.status, 204)
  assert_eq(
    allowed.headers.get("access-control-allow-origin"),
    Some("https://app.example.com"),
  )
  assert_eq(allowed.headers.get("access-control-allow-methods"), Some("POST"))
  assert_true(
    allowed.headers
    .get("access-control-allow-headers")
    .unwrap_or("")
    .contains("x-custom"),
  )
  assert_eq(
    allowed.headers.get("vary"),
    Some(
      "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
    ),
  )
  assert_eq(counter.val, 0)
  let undeclared_origin = dispatch_at(
    router,
    make_request(@core.Method::Options, "/data", headers=[
      ("origin", "https://evil.example.com"),
      ("access-control-request-method", "POST"),
    ]),
  )
  assert_eq(undeclared_origin.status, 403)
  assert_eq(undeclared_origin.headers.get("access-control-allow-origin"), None)
  let plain = must(Router::new([echo_endpoint()]))
  let no_cors = dispatch_at(
    plain,
    make_request(@core.Method::Options, "/echo", headers=[
      ("origin", "https://app.example.com"),
      ("access-control-request-method", "POST"),
    ]),
  )
  assert_eq(no_cors.status, 403)
}

///|
async test "BV-32 actual request CORS allowlist" {
  let counter : Ref[Int32] = { val: 0, }
  let router = cors_router(counter)
  let body = @utf8.encode("{\"name\":\"ren\"}")
  let declared_origin = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/data",
      headers=[
        ("content-type", "application/json"),
        ("x-custom", "1"),
        ("origin", "https://app.example.com"),
        ("host", "api.example.com"),
      ],
      body~,
    ),
  )
  assert_eq(declared_origin.status, 200)
  assert_eq(
    declared_origin.headers.get("access-control-allow-origin"),
    Some("https://app.example.com"),
  )
  assert_eq(
    declared_origin.headers.get("access-control-expose-headers"),
    Some("x-total"),
  )
  let undeclared = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/data",
      headers=[
        ("content-type", "application/json"),
        ("x-custom", "1"),
        ("origin", "https://evil.example.com"),
        ("host", "api.example.com"),
      ],
      body~,
    ),
  )
  assert_eq(undeclared.status, 403)
  assert_eq(counter.val, 1)
  let no_origin = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/data",
      headers=[("content-type", "application/json"), ("x-custom", "1")],
      body~,
    ),
  )
  assert_eq(no_origin.status, 200)
  assert_eq(no_origin.headers.get("access-control-allow-origin"), None)
  let same_origin = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/data",
      headers=[
        ("content-type", "application/json"),
        ("x-custom", "1"),
        ("origin", "https://api.example.com"),
        ("host", "api.example.com"),
      ],
      body~,
    ),
  )
  assert_eq(same_origin.status, 200)
  assert_eq(same_origin.headers.get("access-control-allow-origin"), None)
}

///|
test "BV-33 CORS declaration rejections" {
  assert_true(cors(origins=["*"], credentials=true) is Err(_))
  assert_true(
    cors_from_json(
      obj([
        ("origins", @json.Json::array([str("https://app.example.com")])),
        ("allowMethods", @json.Json::array([str("POST")])),
      ]),
    )
    is Err(_),
  )
  let instance = @core.Instance::new()
  let session = requirement_runner(
    @core.Requirement::new(name="session", provides=[
      @core.Capability::of("session", instance),
    ]),
    fn(_) { Err(requirement_failure(401, "unauthorized")) },
  )
  let csrf = requirement_runner(
    @core.Requirement::new(
      name="csrf",
      provides=[@core.Capability::of("csrf", instance)],
      requires=[@core.CapabilityRequirement::Specific("session", instance)],
    ),
    fn(_) { Err(requirement_failure(403, "csrf_failed")) },
  )
  let with_csrf = endpoint(
    method=@core.Method::Post,
    path="/a",
    input=json_input(s_obj([])),
    output=JsonOutput(s_obj([])),
    auth=Requirements([session, csrf]),
    cors=Some(must(cors(origins=["https://app.example.com"], credentials=true))),
    handler=_ => json_response(obj([])),
  )
  assert_true(with_csrf is Err(_))
  let session_no_credentials = endpoint(
    method=@core.Method::Post,
    path="/b",
    input=json_input(s_obj([])),
    output=JsonOutput(s_obj([])),
    auth=Requirements([session]),
    cors=Some(must(cors(origins=["https://app.example.com"]))),
    handler=_ => json_response(obj([])),
  )
  assert_true(session_no_credentials is Err(_))
  let with_webhook = endpoint(
    method=@core.Method::Post,
    path="/c",
    input=json_input(s_obj([])),
    output=JsonOutput(s_obj([])),
    auth=Public,
    webhook=Some(
      must(webhook(signature_header="x-signature", verify=_ => true)),
    ),
    cors=Some(must(cors(origins=["https://app.example.com"]))),
    handler=_ => json_response(obj([])),
  )
  assert_true(with_webhook is Err(_))
}

///|
async test "BV-34 CSV formula injection and escaping" {
  let declared = must(
    endpoint(
      method=@core.Method::Get,
      path="/export",
      input=no_input(),
      output=CsvOutput(["name", "note"]),
      auth=Public,
      handler=_ => {
        csv_response([
          ["=1+1", "+x"],
          ["-x", "@x"],
          ["say \"hi\"", "line\nbreak"],
          ["plain", "a,b"],
        ])
      },
    ),
  )
  let router = must(Router::new([declared]))
  let response = dispatch_at(router, make_request(@core.Method::Get, "/export"))
  assert_eq(response.status, 200)
  let text = response.body_text()
  assert_true(text.contains("'=1+1,'+x"))
  assert_true(text.contains("'-x,'@x"))
  assert_true(text.contains("\"say \"\"hi\"\"\""))
  assert_true(text.contains("\"line\nbreak\""))
  assert_true(text.contains("\"a,b\""))
}

///|
async test "BV-35 SSE events validate and drop" {
  let declared = must(
    endpoint(
      method=@core.Method::Get,
      path="/events",
      input=no_input(),
      output=SseOutput([
        ("tick", s_obj([("n", must(@validation.number_schema()))])),
      ]),
      auth=Public,
      handler=_ => {
        sse_response([
          sse_event("tick", obj([("n", num(1.0))])),
          sse_event("mystery", obj([])),
          sse_event("tick", obj([("n", num(2.0))]), retry_ms=Some(-5L)),
          sse_event("tick", obj([("n", str("x"))])),
        ])
      },
    ),
  )
  let router = must(Router::new([declared]))
  let response = dispatch_at(router, make_request(@core.Method::Get, "/events"))
  assert_eq(response.status, 200)
  assert_eq(response.headers.get("content-type"), Some("text/event-stream"))
  assert_eq(response.body_text(), "event: tick\ndata: {\"n\":1}\n\n")
  let dropped = encode_sse_event(
    [("tick", s_obj([]))],
    sse_event("tick", obj([]), retry_ms=Some(-1L)),
  )
  match dropped {
    Err(issue) => assert_eq(issue.code, "invalid_retry")
    Ok(_) => fail("expected invalid_retry")
  }
}

///|
async test "BV-36 socket upgrade verdicts" {
  let declared = must(
    endpoint(
      method=@core.Method::Get,
      path="/socket",
      input=no_input(),
      output=SocketOutput(s_obj([("text", s_str())])),
      auth=Public,
      status=101,
      handler=_ => socket_response(),
    ),
  )
  // A socket output declared with any other status is refused:
  // the accepted upgrade answers 101 and nothing else.
  assert_true(
    endpoint(
      method=@core.Method::Get,
      path="/socket",
      input=no_input(),
      output=SocketOutput(s_obj([("text", s_str())])),
      auth=Public,
      handler=_ => socket_response(),
    )
    is Err(_),
  )
  let router = must(Router::new([declared]))
  let plain = dispatch_at(router, make_request(@core.Method::Get, "/socket"))
  assert_eq(plain.status, 426)
  assert_eq(error_code(plain), "upgrade_required")
  let cross_origin = dispatch_at(
    router,
    make_request(@core.Method::Get, "/socket", headers=[
      ("upgrade", "websocket"),
      ("connection", "Upgrade"),
      ("origin", "https://evil.example.com"),
      ("host", "api.example.com"),
    ]),
  )
  assert_eq(cross_origin.status, 403)
  let accepted = dispatch_at(
    router,
    make_request(@core.Method::Get, "/socket", headers=[
      ("upgrade", "websocket"),
      ("connection", "Upgrade"),
      ("origin", "https://api.example.com"),
      ("host", "api.example.com"),
    ]),
  )
  assert_eq(accepted.status, 101)
  assert_true(
    validate_socket_message(s_obj([("text", s_str())]), "{\"text\":\"hi\"}")
    is Ok(_),
  )
  assert_true(
    validate_socket_message(s_obj([("text", s_str())]), "{}") is Err(_),
  )
}
