///|
/// Conformance vectors BV-28..BV-30: webhooks.
fn webhook_router(counter : Ref[Int32], reports : Array[ErrorReport]) -> Router {
  let declared = must(
    endpoint(
      method=@core.Method::Post,
      path="/hook",
      input=json_input(s_obj([("event", s_str())])),
      output=JsonOutput(s_obj([("ok", @validation.boolean_schema())])),
      auth=Public,
      webhook=Some(
        must(
          webhook(signature_header="x-signature", verify=context => {
            if context.signature == "throw" {
              raise_failure("verify exploded")
            }
            context.signature == "good"
          }),
        ),
      ),
      max_body_bytes=64L,
      handler=_ => {
        counter.val += 1
        json_response(obj([("ok", @json.Json::boolean(true))]))
      },
    ),
  )
  must(
    Router::new([declared], on_error=Some(fn(report) { reports.push(report) })),
  )
}

///|
async fn post_hook(
  router : Router,
  signature~ : String? = Some("good"),
  content_type~ : String = "application/json",
  body~ : String = "{\"event\":\"paid\"}",
) -> @core.Response {
  let headers : Array[(String, String)] = [("content-type", content_type)]
  match signature {
    Some(value) => headers.push(("x-signature", value))
    None => ()
  }
  dispatch_at(
    router,
    make_request(@core.Method::Post, "/hook", headers~, body=@utf8.encode(body)),
  )
}

///|
async test "BV-28 webhook signature verdicts are unified" {
  let counter : Ref[Int32] = { val: 0, }
  let reports : Array[ErrorReport] = []
  let router = webhook_router(counter, reports)
  assert_eq(post_hook(router).status, 200)
  assert_eq(counter.val, 1)
  for signature in [Some("bad"), None, Some(""), Some("throw")] {
    let response = post_hook(router, signature~)
    assert_eq(response.status, 400)
    assert_eq(error_code(response), "webhook_signature_invalid")
  }
  assert_eq(counter.val, 1)
  assert_eq(reports.length(), 1)
  assert_eq(reports[0].kind, "webhook_verify_failed")
}

///|
async test "BV-29 webhook size before verify, media after" {
  let counter : Ref[Int32] = { val: 0, }
  let reports : Array[ErrorReport] = []
  let router = webhook_router(counter, reports)
  let oversized = post_hook(
    router,
    signature=Some("bad"),
    body="{\"event\":\"a very long event name that surely exceeds the declared cap\"}",
  )
  assert_eq(oversized.status, 413)
  let wrong_media = post_hook(router, content_type="text/plain")
  assert_eq(wrong_media.status, 415)
  assert_eq(counter.val, 0)
}

///|
test "BV-30 webhook declaration rejections" {
  let hook = must(webhook(signature_header="x-signature", verify=_ => true))
  let instance = @core.Instance::new()
  let session = requirement_runner(
    @core.Requirement::new(name="session", provides=[
      @core.Capability::of("session", instance),
    ]),
    fn(_) { Err(requirement_failure(401, "unauthorized")) },
  )
  let with_session = endpoint(
    method=@core.Method::Post,
    path="/hook",
    input=json_input(s_obj([])),
    output=JsonOutput(s_obj([])),
    auth=Requirements([session]),
    webhook=Some(hook),
    handler=_ => json_response(obj([])),
  )
  assert_true(with_session is Err(_))
  let store = must(@stores.MemoryStore::new())
  let idem_store : &@stores.IdempotencyStore = store
  let with_idempotency = endpoint(
    method=@core.Method::Post,
    path="/hook",
    input=json_input(s_obj([])),
    output=JsonOutput(s_obj([])),
    auth=Public,
    webhook=Some(hook),
    idempotency=Some(
      must(
        idempotency(
          store=idem_store,
          principal=fn(_) { Ok("ren") },
          pending_ms=1000L,
          completed_ms=1000L,
          max_response_bytes=100L,
        ),
      ),
    ),
    handler=_ => json_response(obj([])),
  )
  assert_true(with_idempotency is Err(_))
  let redeclared = endpoint(
    method=@core.Method::Post,
    path="/hook",
    input=json_input(s_obj([]), headers=Some(s_obj([("x-signature", s_str())]))),
    output=JsonOutput(s_obj([])),
    auth=Public,
    webhook=Some(hook),
    handler=_ => json_response(obj([])),
  )
  assert_true(redeclared is Err(_))
}
