///|
test "FV-14 form metadata maps kinds and refuses uncarryable fields" {
  let body_schema = must(
    @validation.object_schema([
      ("email", @validation.email_schema()),
      ("avatar", must(@validation.file_schema(types=["image/png"]))),
      (
        "age",
        @validation.optional_schema(must(@validation.coerce_number_schema())),
      ),
      ("agree", @validation.coerce_boolean_schema()),
      ("count", must(@validation.number_schema())),
      ("subscribe", @validation.boolean_schema()),
      (
        "tags",
        must(@validation.array_schema(must(@validation.string_schema()))),
      ),
      (
        "nickname",
        @validation.optional_schema(must(@validation.string_schema())),
      ),
    ]),
  )
  let declaration = obj([
    (
      "input",
      obj([
        ("bodyKind", str("multipart")),
        ("body", body_schema.description().unwrap()),
      ]),
    ),
  ])
  let fields = must(form_fields(declaration))
  let by_name = fn(name : String) {
    fields.filter(fn(field) { field.name == name })[0]
  }
  assert_eq(by_name("email").input_type, "email")
  assert_eq(by_name("avatar").input_type, "file")
  assert_eq(by_name("avatar").accept, ["image/png"])
  assert_eq(by_name("age").input_type, "text")
  assert_eq(by_name("agree").input_type, "text")
  assert_eq(by_name("count").input_type, "number")
  assert_eq(by_name("subscribe").input_type, "checkbox")
  assert_true(by_name("tags").multiple)
  assert_false(by_name("nickname").required)
  // Nested object names the field in the error.
  let nested_schema = must(
    @validation.object_schema([
      (
        "address",
        must(
          @validation.object_schema([
            ("city", must(@validation.string_schema())),
          ]),
        ),
      ),
    ]),
  )
  let nested = obj([
    (
      "input",
      obj([
        ("bodyKind", str("json")),
        ("body", nested_schema.description().unwrap()),
      ]),
    ),
  ])
  match form_fields(nested) {
    Ok(_) => abort("nested object must be refused")
    Err(error) => assert_true(error.location.contains("address"))
  }
  // Collection rules: arrays gather, scalars take first, empty
  // optional coerce is omitted.
  let collected = collect_form_values(fields, [
    ("tags", "a"),
    ("tags", "b"),
    ("email", "ren@example.com"),
    ("email", "other@example.com"),
    ("age", ""),
  ])
  assert_eq(
    @validation.json_field(collected, "tags"),
    Some(@json.Json::array([str("a"), str("b")])),
  )
  assert_eq(
    @validation.json_field(collected, "email"),
    Some(str("ren@example.com")),
  )
  assert_eq(@validation.json_field(collected, "age"), None)
}

///|
fn client_declaration(
  method : String,
  path : String,
  extra : Array[(String, @json.Json)],
) -> @json.Json {
  let pairs : Array[(String, @json.Json)] = [
    ("method", str(method)),
    ("path", str(path)),
    ("status", @json.Json::number(201.0)),
    (
      "input",
      obj([
        ("params", @json.Json::null()),
        ("query", @json.Json::null()),
        ("headers", @json.Json::null()),
        ("bodyKind", str("json")),
        (
          "body",
          must(
            @validation.object_schema([
              ("name", must(@validation.string_schema())),
            ]),
          )
          .description()
          .unwrap(),
        ),
      ]),
    ),
    (
      "output",
      obj([
        ("kind", str("json")),
        (
          "schema",
          must(
            @validation.object_schema([
              ("id", must(@validation.string_schema())),
            ]),
          )
          .description()
          .unwrap(),
        ),
      ]),
    ),
    ("auth", obj([("kind", str("public"))])),
    ("errors", @json.Json::array([])),
    ("responseHeaders", @json.Json::array([])),
  ]
  for pair in extra {
    pairs.push(pair)
  }
  obj(pairs)
}

///|
test "FV-15 client generation covers csrf, idempotency, multipart, rest" {
  let csrf_auth = (
    "auth",
    obj([
      ("kind", str("requirements")),
      (
        "requirements",
        @json.Json::array([
          obj([
            ("name", str("csrf")),
            ("provides", @json.Json::array([str("csrf")])),
            ("requires", @json.Json::array([str("session")])),
          ]),
        ]),
      ),
    ]),
  )
  let declarations = @json.Json::array([
    client_declaration("POST", "/things", [
      csrf_auth,
      ("idempotency", obj([("pendingMs", @json.Json::number(1000.0))])),
    ]),
    client_declaration("GET", "/files/[...path]", []),
  ])
  let source = must(generate_client(declarations, ["createThing", "getFile"]))
  assert_true(source.contains("export async function createThing"))
  assert_true(source.contains("x-csrf-token"))
  assert_true(source.contains("kamski_csrf"))
  assert_true(source.contains("idempotency-key"))
  assert_true(source.contains("crypto.randomUUID()"))
  assert_true(source.contains("encodeURIComponent(segment)"))
  assert_true(source.contains("class DeclaredApiError"))
  // SSE and webhook endpoints are refused by kind.
  let sse = client_declaration("GET", "/events", [
    ("output", obj([("kind", str("sse"))])),
  ])
  // The output key is duplicated in the fixture; rebuild cleanly.
  let sse_declaration = obj([
    ("method", str("GET")),
    ("path", str("/events")),
    ("status", @json.Json::number(200.0)),
    (
      "input",
      obj([
        ("params", @json.Json::null()),
        ("query", @json.Json::null()),
        ("headers", @json.Json::null()),
        ("bodyKind", str("none")),
        ("body", @json.Json::null()),
      ]),
    ),
    ("output", obj([("kind", str("sse"))])),
    ("auth", obj([("kind", str("public"))])),
    ("errors", @json.Json::array([])),
    ("responseHeaders", @json.Json::array([])),
  ])
  let _ = sse
  assert_true(
    generate_client(@json.Json::array([sse_declaration]), ["events"]) is Err(_),
  )
  let webhook_declaration = client_declaration("POST", "/hook", [
    ("webhook", obj([("signatureHeader", str("x-signature"))])),
  ])
  assert_true(
    generate_client(@json.Json::array([webhook_declaration]), ["hook"])
    is Err(_),
  )
  assert_true(generate_client(declarations, ["onlyOne"]) is Err(_))
}

///|
test "FV-16 CSP default, unsafe refusal, static generation has no nonce" {
  let policy = default_csp().policy()
  assert_true(policy.contains("default-src 'self'"))
  assert_true(policy.contains("object-src 'none'"))
  assert_true(policy.contains("frame-ancestors 'none'"))
  assert_true(
    csp_decl([("script-src", ["'self'", "'unsafe-inline'"])]) is Err(_),
  )
  assert_true(csp_decl([("script-src", ["'unsafe-eval'"])]) is Err(_))
  let page = must(simple_page("/about", render_mode=StaticRender))
  let front = must(
    frontend(pages=[page], nonce_source=Some(fn() { "staticnonce" })),
  )
  let documents = must(front.generate_static())
  assert_false(documents[0].html.contains("nonce"))
}

///|
test "sitemap needs a site and excludes static error pages" {
  let page = must(
    simple_page(
      "/about",
      render_mode=StaticRender,
      sitemap=Some(must(sitemap_decl())),
    ),
  )
  let error_page = must(
    error_page_decl(status=404, render_mode=StaticRender, render=fn(_) {
      Ok(text("missing"))
    }),
  )
  let without_site = must(frontend(pages=[page], error_pages=[error_page]))
  assert_true(without_site.sitemap_entries() is Err(_))
  let documents = must(without_site.generate_static())
  assert_true(documents.any(fn(doc) { doc.path == "/404.html" }))
  let site = must(@core.SiteOrigin::parse("https://example.com"))
  let with_site = must(
    frontend(pages=[page], error_pages=[error_page], site=Some(site)),
  )
  let entries = must(with_site.sitemap_entries())
  assert_eq(entries.length(), 1)
  assert_eq(entries[0].loc, "https://example.com/about")
  assert_true(
    render_sitemap(entries).contains("<loc>https://example.com/about</loc>"),
  )
}
