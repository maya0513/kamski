///|
/// Conformance vectors BV-08..BV-12 and BV-34..BV-41, BV-52..BV-56.
async test "BV-08 declared error, undeclared error, handler panic" {
  let reports : Array[ErrorReport] = []
  let declared = must(
    endpoint(
      method=@core.Method::Post,
      path="/book",
      input=json_input(s_obj([("slot", s_str())])),
      output=JsonOutput(s_obj([("ok", @validation.boolean_schema())])),
      auth=Public,
      errors=[declared_error(409, s_obj([("error", s_str())]))],
      handler=ctx => {
        let slot = match @validation.json_field(ctx.body, "slot") {
          Some(@json.Json::String(value)) => value
          _ => ""
        }
        if slot == "taken" {
          declared_error_response(409, obj([("error", str("slot_taken"))]))
        } else if slot == "undeclared" {
          declared_error_response(418, obj([("error", str("teapot"))]))
        } else {
          fail_handler("boom with secret detail")
        }
      },
    ),
  )
  let router = must(
    Router::new([declared], on_error=Some(fn(report) { reports.push(report) })),
  )
  let conflict = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/book",
      headers=[("content-type", "application/json")],
      body=@utf8.encode("{\"slot\":\"taken\"}"),
    ),
  )
  assert_eq(conflict.status, 409)
  assert_eq(error_code(conflict), "slot_taken")
  let undeclared = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/book",
      headers=[("content-type", "application/json")],
      body=@utf8.encode("{\"slot\":\"undeclared\"}"),
    ),
  )
  assert_eq(undeclared.status, 500)
  assert_eq(error_code(undeclared), "internal_error")
  let panic = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/book",
      headers=[("content-type", "application/json")],
      body=@utf8.encode("{\"slot\":\"other\"}"),
    ),
  )
  assert_eq(panic.status, 500)
  assert_true(!panic.body_text().contains("secret"))
  assert_eq(reports.length(), 2)
  assert_eq(reports[1].kind, "handler_failed")
}

///|
async test "BV-09/BV-12 output and response header validation" {
  let bad_output = must(
    endpoint(
      method=@core.Method::Get,
      path="/bad",
      input=no_input(),
      output=JsonOutput(s_obj([("name", s_str())])),
      auth=Public,
      handler=_ => json_response(obj([("name", num(1.0))])),
    ),
  )
  let missing_header = must(
    endpoint(
      method=@core.Method::Get,
      path="/header",
      input=no_input(),
      output=JsonOutput(s_obj([("ok", @validation.boolean_schema())])),
      auth=Public,
      response_headers=[
        header_decl("x-total", must(@validation.coerce_number_schema(int=true))),
      ],
      handler=_ => json_response(obj([("ok", @json.Json::boolean(true))])),
    ),
  )
  let good_header = must(
    endpoint(
      method=@core.Method::Get,
      path="/header-ok",
      input=no_input(),
      output=JsonOutput(s_obj([("ok", @validation.boolean_schema())])),
      auth=Public,
      response_headers=[
        header_decl("X-Total", must(@validation.coerce_number_schema(int=true))),
      ],
      handler=_ => {
        json_response(obj([("ok", @json.Json::boolean(true))])).with_header(
          "x-total", "42",
        )
      },
    ),
  )
  let router = must(Router::new([bad_output, missing_header, good_header]))
  let bad = dispatch_at(router, make_request(@core.Method::Get, "/bad"))
  assert_eq(bad.status, 500)
  assert_true(!bad.body_text().contains("name"))
  let missing = dispatch_at(router, make_request(@core.Method::Get, "/header"))
  assert_eq(missing.status, 500)
  let good = dispatch_at(router, make_request(@core.Method::Get, "/header-ok"))
  assert_eq(good.status, 200)
  assert_eq(good.headers.get("x-total"), Some("42"))
}

///|
async test "BV-10/BV-11 noContent, HEAD, status 205" {
  let declared = must(
    endpoint(
      method=@core.Method::Delete,
      path="/thing",
      input=no_input(),
      output=NoContentOutput,
      auth=Public,
      status=204,
      handler=_ => no_content_response(),
    ),
  )
  let head = must(
    endpoint(
      method=@core.Method::Head,
      path="/thing",
      input=no_input(),
      output=NoContentOutput,
      auth=Public,
      status=200,
      handler=_ => no_content_response(),
    ),
  )
  let router = must(Router::new([declared, head]))
  let deleted = dispatch_at(
    router,
    make_request(@core.Method::Delete, "/thing"),
  )
  assert_eq(deleted.status, 204)
  assert_eq(deleted.body.length(), 0)
  assert_eq(deleted.headers.get("content-type"), None)
  let headed = dispatch_at(router, make_request(@core.Method::Head, "/thing"))
  assert_eq(headed.status, 200)
  let head_body = endpoint(
    method=@core.Method::Head,
    path="/other",
    input=no_input(),
    output=JsonOutput(s_obj([])),
    auth=Public,
    handler=_ => json_response(obj([])),
  )
  assert_true(head_body is Err(_))
  let status_205 = endpoint(
    method=@core.Method::Get,
    path="/reset",
    input=no_input(),
    output=NoContentOutput,
    auth=Public,
    status=205,
    handler=_ => no_content_response(),
  )
  assert_true(status_205 is Err(_))
}

///|
test "BV-37/BV-38 pagination" {
  let items : Array[@json.Json] = []
  for i in 1..<=25 {
    items.push(num(i.to_double()))
  }
  let page = paginate(items, page=2, per_page=10)
  assert_eq(page.items.length(), 10)
  assert_eq(page.total, 25)
  assert_eq(page.total_pages, 3)
  let empty = paginate(([] : Array[@json.Json]), page=1, per_page=10)
  assert_eq(empty.total_pages, 0)
  let beyond = paginate(items, page=99, per_page=10)
  assert_eq(beyond.items.length(), 0)
  assert_eq(beyond.page, 99)
  assert_eq(beyond.total, 25)
  assert_eq(extra_page_numbers(3), [2, 3])
  assert_eq(extra_page_numbers(1), [])
  let thrown = try {
    ignore(paginate(items, page=0, per_page=10))
    false
  } catch {
    _ => true
  }
  assert_true(thrown)
  let thrown_negative = try {
    ignore(paginate(items, page=1, per_page=-1))
    false
  } catch {
    _ => true
  }
  assert_true(thrown_negative)
}

///|
test "BV-39/BV-40 site origin and override env" {
  assert_true(@core.SiteOrigin::parse("https://example.com/blog") is Err(_))
  assert_true(absolute_url(None, "/x") is Err(_))
  let site = must(@core.SiteOrigin::parse("https://example.com"))
  let declared = site_decl(origin=Some(site), override_env=Some("SITE_ORIGIN"))
  let overridden = must(
    declared.resolve([("SITE_ORIGIN", "https://staging.example.com")]),
  )
  assert_eq(overridden.unwrap().to_string(), "https://staging.example.com")
  let plain = must(declared.resolve([]))
  assert_eq(plain.unwrap().to_string(), "https://example.com")
  // The declared site itself is untouched by the override.
  assert_eq(site.to_string(), "https://example.com")
}

///|
test "BV-41 deferred binding" {
  assert_true(bind_deferred([], []) is Err(_))
  let bound : Array[String] = []
  let entry = fn(id : String, fails : Bool) {
    deferred_entry(id~, name=id, bind=fn(_) {
      if fails {
        Err(
          @validation.DeclarationError::new(
            kind="bind_failed",
            location=id,
            cause="no value",
            fix="set the value",
          ),
        )
      } else {
        bound.push(id)
        Ok(())
      }
    })
  }
  assert_true(
    bind_deferred([entry("a", false), entry("a", false)], []) is Err(_),
  )
  let failed = bind_deferred(
    [entry("first", false), entry("second", true), entry("third", false)],
    [],
  )
  match failed {
    Err(error) => assert_true(error.cause.contains("entry 1"))
    Ok(_) => fail("expected bind failure")
  }
  assert_eq(bound, ["first"])
}
