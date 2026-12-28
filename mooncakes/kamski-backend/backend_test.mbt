///|
/// Conformance vectors BV-01..BV-12 from .local/spec/VECTORS.md.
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
fn num(value : Double) -> @json.Json {
  @json.Json::number(value)
}

///|
fn s_str() -> @validation.Schema {
  must(@validation.string_schema())
}

///|
fn s_obj(fields : Array[(String, @validation.Schema)]) -> @validation.Schema {
  must(@validation.object_schema(fields))
}

///|
fn make_request(
  method : @core.Method,
  path : String,
  headers~ : Array[(String, String)] = [],
  body~ : Bytes = b"",
  query~ : String = "",
) -> @core.Request {
  must(
    @core.Request::new(
      method~,
      path~,
      query~,
      headers=@core.Headers::new(headers),
      body~,
    ),
  )
}

///|
async fn dispatch_at(
  router : Router,
  request : @core.Request,
  now_ms~ : Int64 = 1000L,
  client_ip~ : String? = None,
) -> @core.Response {
  router.dispatch(request, dispatch_context(now_ms~, client_ip~))
}

///|
fn error_code(response : @core.Response) -> String {
  let parsed = @json.parse(response.body_text()) catch {
    _ => @json.Json::null()
  }
  match @validation.json_field(parsed, "error") {
    Some(@json.Json::String(code)) => code
    _ => ""
  }
}

///|
fn echo_endpoint() -> Endpoint {
  must(
    endpoint(
      method=@core.Method::Post,
      path="/echo",
      input=json_input(s_obj([("name", s_str())])),
      output=JsonOutput(s_obj([("name", s_str())])),
      auth=Public,
      handler=ctx => json_response(ctx.body),
    ),
  )
}

///|
async test "BV-01 unknown path and unbound method are JSON 404" {
  let router = must(Router::new([echo_endpoint()]))
  let unknown = dispatch_at(router, make_request(@core.Method::Get, "/nope"))
  assert_eq(unknown.status, 404)
  assert_eq(error_code(unknown), "not_found")
  assert_eq(unknown.headers.get("content-type"), Some("application/json"))
  let unbound = dispatch_at(router, make_request(@core.Method::Get, "/echo"))
  assert_eq(unbound.status, 404)
  assert_eq(error_code(unbound), "not_found")
  // Fallthrough distinguishes an unbound path from a bound one.
  let fallthrough = router.dispatch_or_fallthrough(
    make_request(@core.Method::Get, "/nope"),
    dispatch_context(now_ms=1000L),
  )
  assert_true(fallthrough is None)
  let bound = router.dispatch_or_fallthrough(
    make_request(@core.Method::Get, "/echo"),
    dispatch_context(now_ms=1000L),
  )
  assert_eq(bound.unwrap().status, 404)
}

///|
fn guarded_endpoint() -> Endpoint {
  let instance = @core.Instance::new()
  let session = requirement_runner(
    @core.Requirement::new(name="session", provides=[
      @core.Capability::of("session", instance),
    ]),
    fn(_) { Err(requirement_failure(401, "unauthorized")) },
  )
  must(
    endpoint(
      method=@core.Method::Post,
      path="/guarded",
      input=json_input(s_obj([("name", s_str())])),
      output=JsonOutput(s_obj([("name", s_str())])),
      auth=Requirements([session]),
      handler=ctx => json_response(ctx.body),
      max_body_bytes=16L,
    ),
  )
}

///|
async test "BV-02/BV-03 auth precedes validation, size precedes auth" {
  let router = must(Router::new([guarded_endpoint()]))
  let invalid = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/guarded",
      headers=[("content-type", "application/json")],
      body=@utf8.encode("{\"name\":1}"),
    ),
  )
  assert_eq(invalid.status, 401)
  let oversized = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/guarded",
      headers=[("content-type", "application/json")],
      body=@utf8.encode("{\"name\":\"a much longer name\"}"),
    ),
  )
  assert_eq(oversized.status, 413)
  assert_eq(error_code(oversized), "payload_too_large")
}

///|
async test "BV-04 media type, invalid JSON, empty body" {
  let router = must(Router::new([echo_endpoint()]))
  let wrong_media = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/echo",
      headers=[("content-type", "text/plain")],
      body=@utf8.encode("{}"),
    ),
  )
  assert_eq(wrong_media.status, 415)
  assert_eq(error_code(wrong_media), "unsupported_media_type")
  let invalid = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/echo",
      headers=[("content-type", "application/json")],
      body=@utf8.encode("{nope"),
    ),
  )
  assert_eq(invalid.status, 400)
  assert_eq(error_code(invalid), "invalid_json")
  let empty = dispatch_at(
    router,
    make_request(@core.Method::Post, "/echo", headers=[
      ("content-type", "application/json"),
    ]),
  )
  assert_eq(empty.status, 400)
  assert_eq(error_code(empty), "invalid_json")
  let ok = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/echo",
      headers=[("content-type", "application/vnd.example+json; charset=utf-8")],
      body=@utf8.encode("{\"name\":\"ren\",\"extra\":1}"),
    ),
  )
  assert_eq(ok.status, 200)
  assert_eq(ok.body_text(), "{\"name\":\"ren\"}")
}

///|
async test "BV-05 input issues combine across positions" {
  let declared = must(
    endpoint(
      method=@core.Method::Post,
      path="/items/[id]",
      input=json_input(
        s_obj([("name", s_str())]),
        params=Some(s_obj([("id", @validation.email_schema())])),
        query=Some(
          s_obj([("page", must(@validation.coerce_number_schema(int=true)))]),
        ),
      ),
      output=JsonOutput(s_obj([("ok", @validation.boolean_schema())])),
      auth=Public,
      handler=_ => json_response(obj([("ok", @json.Json::boolean(true))])),
    ),
  )
  let router = must(Router::new([declared]))
  let response = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/items/not-an-email",
      headers=[("content-type", "application/json")],
      body=@utf8.encode("{\"name\":1}"),
      query="page=abc",
    ),
  )
  assert_eq(response.status, 400)
  assert_eq(error_code(response), "validation_failed")
  let parsed = @json.parse(response.body_text())
  let issues = match @validation.json_field(parsed, "issues") {
    Some(@json.Json::Array(items)) => items
    _ => []
  }
  assert_eq(issues.length(), 3)
}

///|
test "BV-06 placement declaration errors" {
  let coerce = must(@validation.coerce_number_schema())
  let body_coerce = endpoint(
    method=@core.Method::Post,
    path="/a",
    input=json_input(s_obj([("n", coerce)])),
    output=NoContentOutput,
    auth=Public,
    status=204,
    handler=_ => no_content_response(),
  )
  assert_true(body_coerce is Err(_))
  let file = must(@validation.file_schema())
  let query_file = endpoint(
    method=@core.Method::Get,
    path="/b",
    input=no_input(query=Some(s_obj([("f", file)]))),
    output=NoContentOutput,
    auth=Public,
    status=204,
    handler=_ => no_content_response(),
  )
  assert_true(query_file is Err(_))
  let params_number = endpoint(
    method=@core.Method::Get,
    path="/c/[id]",
    input=no_input(
      params=Some(s_obj([("id", must(@validation.number_schema()))])),
    ),
    output=NoContentOutput,
    auth=Public,
    status=204,
    handler=_ => no_content_response(),
  )
  assert_true(params_number is Err(_))
  let undescribed = endpoint(
    method=@core.Method::Get,
    path="/d",
    input=no_input(
      query=Some(s_obj([("q", @validation.undescribed_schema(s_str()))])),
    ),
    output=NoContentOutput,
    auth=Public,
    status=204,
    handler=_ => no_content_response(),
  )
  assert_true(undescribed is Err(_))
  let implicit_public = endpoint(
    method=@core.Method::Get,
    path="/e",
    input=no_input(),
    output=NoContentOutput,
    auth=Requirements([]),
    status=204,
    handler=_ => no_content_response(),
  )
  assert_true(implicit_public is Err(_))
}
