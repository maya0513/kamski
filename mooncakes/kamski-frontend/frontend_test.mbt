///|
/// Conformance vectors FV-01..FV-16 from .local/spec/VECTORS.md.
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

///|
fn simple_page(
  path : String,
  render_mode~ : RenderMode = ServerRender,
  navigation~ : NavigationMode = DocumentNavigation,
  layouts~ : Array[String] = [],
  head~ : HeadDecl? = None,
  cache~ : PageCacheDecl? = None,
  sitemap~ : SitemapDecl? = None,
  static_paths~ : Array[StaticPath]? = None,
  client_script~ : String? = None,
) -> Result[PageDecl, @validation.DeclarationError] {
  page_decl(
    path~,
    render_mode~,
    navigation~,
    load=fn(_) { props_result(obj([("title", str("Page"))])) },
    render=fn(context) {
      Ok(
        must(
          el(
            "main",
            children=[
              must(el("h1", children=[text("Page")])),
              text(context.path),
            ],
          ),
        ),
      )
    },
    layouts~,
    head~,
    cache~,
    sitemap~,
    static_paths~,
    client_script~,
  )
}

///|
fn make_request(
  method : @core.Method,
  path : String,
  headers~ : Array[(String, String)] = [],
  query~ : String = "",
) -> @core.Request {
  must(
    @core.Request::new(
      method~,
      path~,
      query~,
      headers=@core.Headers::new(headers),
    ),
  )
}

///|
test "FV-01 render/navigation combinations outside the table fail" {
  assert_true(
    simple_page("/a", render_mode=StaticRender, navigation=SpaNavigation) is Err(_),
  )
  assert_true(
    simple_page("/a", render_mode=ClientRender, navigation=SwapNavigation, client_script=Some("/app.js")) is Err(_),
  )
  assert_true(
    simple_page("/a", render_mode=ServerRender, navigation=SpaNavigation) is Err(_),
  )
  assert_true(
    error_page_decl(
      status=404,
      render_mode=ClientRender,
      render=fn(_) { Ok(text("missing")) },
    ) is Err(_),
  )
  // Inert declarations fail too.
  assert_true(
    simple_page(
      "/a",
      render_mode=StaticRender,
      cache=Some(must(page_cache_decl(ttl_seconds=60L))),
    ) is Err(_),
  )
  assert_true(
    simple_page("/a", client_script=Some("/app.js")) is Err(_),
  )
  assert_true(simple_page("/a", render_mode=ClientRender) is Err(_))
  assert_true(
    simple_page("/posts/[id]", render_mode=StaticRender) is Err(_),
  )
}

///|
test "FV-02 same-shape pages and GET endpoints collide, POST coexists" {
  let page_a = must(simple_page("/posts/[id]"))
  let page_b = must(simple_page("/posts/[slug]"))
  assert_true(frontend(pages=[page_a, page_b]) is Err(_))
  let declarations = @json.Json::array([
    obj([("method", str("GET")), ("path", str("/posts/[slug]"))]),
  ])
  assert_true(
    frontend(
      pages=[must(simple_page("/posts/[id]"))],
      endpoint_declarations=Some(declarations),
    ) is Err(_),
  )
  let post_declarations = @json.Json::array([
    obj([("method", str("POST")), ("path", str("/posts/[slug]"))]),
  ])
  assert_true(
    frontend(
      pages=[must(simple_page("/posts/[id]"))],
      endpoint_declarations=Some(post_declarations),
    ) is Ok(_),
  )
}

///|
test "FV-03 static enumeration validates params and encodes paths" {
  let page = must(
    simple_page(
      "/posts/[id]",
      render_mode=StaticRender,
      static_paths=Some([
        static_path([("id", @core.ParamValue::Single("hello world"))]),
        static_path([("id", @core.ParamValue::Single("second"))]),
      ]),
    ),
  )
  let front = must(frontend(pages=[page]))
  let documents = must(front.generate_static())
  assert_eq(documents.length(), 2)
  assert_eq(documents[0].path, "/posts/hello%20world")
  for bad in ["a/b", "", "a\u{1}b"] {
    let bad_page = must(
      simple_page(
        "/posts/[id]",
        render_mode=StaticRender,
        static_paths=Some([
          static_path([("id", @core.ParamValue::Single(bad))]),
        ]),
      ),
    )
    assert_true(must(frontend(pages=[bad_page])).generate_static() is Err(_))
  }
  let duplicate = must(
    simple_page(
      "/posts/[id]",
      render_mode=StaticRender,
      static_paths=Some([
        static_path([("id", @core.ParamValue::Single("x"))]),
        static_path([("id", @core.ParamValue::Single("x"))]),
      ]),
    ),
  )
  assert_true(must(frontend(pages=[duplicate])).generate_static() is Err(_))
}

///|
test "FV-04 text and attributes escape, raw_trusted does not" {
  let html = must(
    el(
      "p",
      attrs=[attr("title", "a \"quote\" & <tag>")],
      children=[text("<b>&"), raw_trusted("<b>raw</b>")],
    ),
  )
  let rendered = render_html(html)
  assert_true(rendered.contains("&lt;b&gt;&amp;"))
  assert_true(rendered.contains("title=\"a &quot;quote&quot; &amp; &lt;tag&gt;\""))
  assert_true(rendered.contains("<b>raw</b>"))
  assert_true(el("br", children=[text("x")]) is Err(_))
  assert_true(el("p", attrs=[attr("class", "a"), attr("class", "b")]) is Err(_))
}

///|
test "FV-05 island markers carry props, trigger none carries nothing" {
  let islands = must(
    island_set([
      must(
        island_decl(
          name="counter",
          trigger=LoadTrigger,
          asset=Some("/assets/counter.js"),
          props_schema=Some(
            must(
              @validation.object_schema([
                ("count", must(@validation.number_schema())),
              ]),
            ),
          ),
        ),
      ),
      must(island_decl(name="static-note", trigger=NoTrigger)),
    ]),
  )
  let marker = must(
    islands.render(
      "counter",
      fallback=text("0"),
      props=Value::VObject([("count", Value::VNumber(3.0))]),
    ),
  )
  let rendered = render_html(marker)
  assert_true(rendered.contains("data-kamski-island=\"counter\""))
  assert_true(rendered.contains("data-kamski-trigger=\"load\""))
  assert_true(rendered.contains("data-kamski-island-props=\"counter\""))
  assert_true(rendered.contains("{\"count\":3}"))
  let quiet = must(
    islands.render("static-note", fallback=text("note"), props=Value::VNull),
  )
  assert_eq(render_html(quiet), "note")
  assert_true(islands.render("ghost", fallback=text("x")) is Err(_))
  assert_true(
    islands.render(
      "counter",
      fallback=text("0"),
      props=Value::VObject([("count", Value::VString("three"))]),
    ) is Err(_),
  )
}

///|
test "FV-06 serializer tags, escapes, and depth boundary" {
  assert_eq(
    must(encode_value(Value::VDate("2026-12-28"))),
    "{\"$kamski\":\"date\",\"value\":\"2026-12-28\"}",
  )
  assert_eq(
    must(decode_value(must(encode_value(Value::VBigInt("-12345678901234567890"))))),
    Value::VBigInt("-12345678901234567890"),
  )
  // A plain object with its own $kamski key round-trips as data.
  let plain = Value::VObject([
    ("$kamski", Value::VString("date")),
    ("value", Value::VString("not a date")),
    ("__proto__", Value::VString("kept")),
  ])
  assert_eq(must(decode_value(must(encode_value(plain)))), plain)
  // Script-breaking text is escaped and round-trips.
  let hostile = Value::VString("</script><script>alert(1)</script> & \u{2028}")
  let encoded = must(encode_value(hostile))
  assert_false(encoded.contains("</script>"))
  assert_true(encoded.contains("\\u003c"))
  assert_eq(must(decode_value(encoded)), hostile)
  // Depth boundary: max containers ok, one more is an error.
  fn nest(depth : Int32) -> Value {
    if depth == 0 {
      Value::VNull
    } else {
      Value::VArray([nest(depth - 1)])
    }
  }
  assert_true(encode_value(nest(serializer_max_depth())) is Ok(_))
  assert_true(encode_value(nest(serializer_max_depth() + 1)) is Err(_))
  assert_true(decode_value("{\"$kamski\":\"mystery\",\"value\":1}") is Err(_))
}

///|
test "FV-07 head merge is later-wins with og:title synthesis" {
  let site_head = must(
    head_decl(
      title=Some("Site"),
      metas=[
        meta_name("description", "site description"),
        meta_property("og:description", "site og"),
      ],
    ),
  )
  let page_head = must(
    head_decl(
      title=Some("Page"),
      metas=[meta_name("description", "page description")],
    ),
  )
  let merged = must(merge_heads([site_head, page_head]))
  assert_eq(merged.title, Some("Page"))
  let rendered = render_head(merged)
  assert_true(rendered.contains("page description"))
  assert_false(rendered.contains("site description"))
  assert_true(
    rendered.contains("<meta property=\"og:title\" content=\"Page\">"),
  )
  // Relative canonical without a site is an error, not a guess.
  let relative = must(head_decl(canonical=Some("/about")))
  assert_true(merge_heads([relative]) is Err(_))
  let site = must(@core.SiteOrigin::parse("https://example.com"))
  let resolved = must(merge_heads([relative], site=Some(site)))
  assert_eq(resolved.canonical, Some("https://example.com/about"))
}

///|
test "serializer bigint, date, tag, and depth boundaries" {
  for text in ["0", "1", "-1", "12345678901234567890"] {
    assert_eq(
      must(decode_value(must(encode_value(Value::VBigInt(text))))),
      Value::VBigInt(text),
    )
  }
  for text in ["", "-", "01", "-01", "-0", "1a", "a1", "+1", "1.0"] {
    assert_true(encode_value(Value::VBigInt(text)) is Err(_))
  }
  for text in [
    "2026-12-28T10:30:00Z",
    "2026-12-28T10:30:00+09:00",
    "2026-12-28T10:30:00-05:00",
  ] {
    assert_eq(
      must(decode_value(must(encode_value(Value::VDate(text))))),
      Value::VDate(text),
    )
  }
  for text in [
    "2026-13-28T10:30:00Z",
    "2026-12-28 10:30:00Z",
    "2026-12-28T10:30:00",
    "2026-12-28T10:30:0Z",
    "2026-12-28T10:30:00*09:00",
    "2026-12-28T10:30:00+0900",
  ] {
    assert_true(encode_value(Value::VDate(text)) is Err(_))
  }
  assert_eq(
    must(decode_value("{\"$kamski\":\"date\",\"value\":\"2026-12-28\"}")),
    Value::VDate("2026-12-28"),
  )
  assert_eq(
    must(decode_value("{\"$kamski\":\"bigint\",\"value\":\"-42\"}")),
    Value::VBigInt("-42"),
  )
  assert_true(
    decode_value("{\"$kamski\":\"bigint\",\"value\":\"-0\"}") is Err(_),
  )
  assert_true(
    encode_value(Value::VArray([Value::VDate("2026-12-28")])) is Err(_),
  )
  assert_true(
    encode_value(Value::VObject([("d", Value::VBigInt("42"))])) is Err(_),
  )
  assert_true(
    decode_value("[{\"$kamski\":\"date\",\"value\":\"2026-12-28\"}]") is Err(_),
  )
  assert_true(
    decode_value("{\"d\":{\"$kamski\":\"bigint\",\"value\":\"42\"}}") is Err(_),
  )
  assert_eq(
    must(
      decode_value(
        "{\"$kamski\":\"date\",\"value\":\"2026-12-28\",\"extra\":1}",
      ),
    ),
    Value::VObject([
      ("$kamski", Value::VString("date")),
      ("value", Value::VString("2026-12-28")),
      ("extra", Value::VNumber(1)),
    ]),
  )
  assert_eq(value_from_json(@json.Json::boolean(true)), Value::VBool(true))
  assert_eq(value_from_json(@json.Json::boolean(false)), Value::VBool(false))
  assert_eq(must(decode_value("true")), Value::VBool(true))
  assert_eq(must(decode_value("false")), Value::VBool(false))
  fn nest_object(depth : Int32) -> Value {
    if depth == 0 {
      Value::VNull
    } else {
      Value::VObject([("a", nest_object(depth - 1))])
    }
  }
  assert_true(encode_value(nest_object(serializer_max_depth())) is Ok(_))
  assert_true(encode_value(nest_object(serializer_max_depth() + 1)) is Err(_))
  let mut array_text = "null"
  let mut object_text = "null"
  for _ in 0..<serializer_max_depth() {
    array_text = "[" + array_text + "]"
    object_text = "{\"a\":" + object_text + "}"
  }
  assert_true(decode_value(array_text) is Ok(_))
  assert_true(decode_value("[" + array_text + "]") is Err(_))
  assert_true(decode_value(object_text) is Ok(_))
  assert_true(decode_value("{\"a\":" + object_text + "}") is Err(_))
}
