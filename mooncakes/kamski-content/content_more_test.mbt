///|
test "TV-06 markdown drops raw HTML, neutralizes schemes, renders tables" {
  let html = render_markdown(
    "# Title\n\n<script>alert(1)</script>\n\nSafe <b>bold</b> text and [click](javascript:alert(1)) and [ok](https://example.com).\n\n| A | B |\n| --- | ---: |\n| 1 | 2 |\n\n- [ ] todo\n- [x] done\n\n~~gone~~ and `code <x>`",
  )
  assert_true(html.contains("<h1>Title</h1>"))
  assert_false(html.contains("<script>"))
  assert_false(html.contains("alert(1)</script>"))
  assert_false(html.contains("<b>bold</b>"))
  assert_true(html.contains("Safe bold text"))
  assert_true(html.contains("href=\"#\""))
  assert_true(html.contains("href=\"https://example.com\""))
  assert_true(html.contains("<table>"))
  assert_true(html.contains("text-align:right"))
  assert_true(html.contains("type=\"checkbox\" disabled"))
  assert_true(html.contains("disabled checked"))
  assert_true(html.contains("<del>gone</del>"))
  assert_true(html.contains("<code>code &lt;x&gt;</code>"))
  // Declared raw HTML passes, dangerous destinations still do not.
  let raw = render_markdown(
    "<div class=\"x\">hi</div>\n\n<a href=\"javascript:alert(1)\">x</a>",
    allow_raw_html=true,
  )
  assert_true(raw.contains("<div class=\"x\">hi</div>"))
  assert_false(raw.contains("javascript:"))
  // Entry HTML is rendered once and cached.
  let store = sample_store()
  let hello = must(store.get("posts", "hello", locale=Some("en"))).unwrap()
  let first = hello.html().unwrap()
  assert_true(first.contains("<strong>bold</strong>"))
  assert_eq(hello.html().unwrap(), first)
}

///|
test "TV-07 frontmatter split and YAML conversion contract" {
  let (yaml, body) = must(split_frontmatter("---\ntitle: Hi\n---\nBody text"))
  assert_eq(yaml, Some("title: Hi"))
  assert_eq(body, "Body text")
  let (yaml, body) = must(split_frontmatter("No frontmatter"))
  assert_eq(yaml, None)
  assert_eq(body, "No frontmatter")
  assert_true(split_frontmatter("---\ntitle: Hi") is Err(_))
  // Core-schema scalars: yes and timestamps stay strings.
  assert_eq(must(yaml_scalar_to_json("yes")), str("yes"))
  assert_eq(must(yaml_scalar_to_json("on")), str("on"))
  assert_eq(must(yaml_scalar_to_json("2026-12-28")), str("2026-12-28"))
  assert_eq(must(yaml_scalar_to_json("true")), @json.Json::boolean(true))
  assert_eq(must(yaml_scalar_to_json("42")), @json.Json::number(42.0))
  assert_eq(must(yaml_scalar_to_json("0x10")), @json.Json::number(16.0))
  assert_eq(must(yaml_scalar_to_json("~")), @json.Json::null())
  assert_true(yaml_scalar_to_json(".inf") is Err(_))
  assert_true(yaml_scalar_to_json(".nan") is Err(_))
  // Duplicate and non-string keys are refused by the adapter.
  assert_true(
    yaml_to_json(
      YamlMapping([
        (YamlString("a"), YamlInt(1L)),
        (YamlString("a"), YamlInt(2L)),
      ]),
    )
    is Err(_),
  )
  assert_true(
    yaml_to_json(YamlMapping([(YamlInt(1L), YamlString("x"))])) is Err(_),
  )
  // Empty block is an empty mapping, parser not consulted.
  let (data, body) = must(
    frontmatter_data("---\n---\nBody", fn(_) {
      Err("parser must not be called")
    }),
  )
  assert_eq(data.stringify(), "{}")
  assert_eq(body, "Body")
  let (data, _) = must(
    frontmatter_data("---\ntitle: Hi\n---\nBody", fn(_) {
      Ok(YamlMapping([(YamlString("title"), YamlString("Hi"))]))
    }),
  )
  assert_eq(@validation.json_field(data, "title"), Some(str("Hi")))
}

///|
test "TV-08 manifest round-trips and refuses unknown keys and versions" {
  let store = sample_store()
  let manifest = store.to_manifest()
  let restored = must(
    content_store_from_manifest(
      collections=[authors_collection(), posts_collection(ServerRuntime)],
      manifest~,
      default_locale=Some("en"),
    ),
  )
  assert_eq(restored.to_manifest().stringify(), manifest.stringify())
  let tampered = @validation.clone_json(manifest)
  match tampered {
    @json.Json::Object(fields) => fields["extra"] = @json.Json::number(1.0)
    _ => ()
  }
  assert_true(
    content_store_from_manifest(
      collections=[authors_collection(), posts_collection(ServerRuntime)],
      manifest=tampered,
    )
    is Err(_),
  )
  let version_two = obj([
    ("version", @json.Json::number(2.0)),
    ("entries", @json.Json::array([])),
  ])
  assert_true(
    content_store_from_manifest(
      collections=[authors_collection()],
      manifest=version_two,
    )
    is Err(_),
  )
}

///|
test "TV-09 feeds convert dates, escape, and refuse relative links" {
  let feed = must(
    feed_decl(
      title="Posts & Notes",
      link="https://example.com/",
      description=Some("Latest"),
      language=Some("en"),
      updated=Some("2026-12-28T09:00:00+09:00"),
    ),
  )
  let items = [
    feed_item(
      title="Hello <world>",
      link="https://example.com/posts/hello",
      summary=Some("First & foremost"),
      published=Some("2026-12-28T09:00:00+09:00"),
    ),
  ]
  let rss = must(render_rss(feed, items))
  assert_true(rss.contains("<title>Posts &amp; Notes</title>"))
  assert_true(rss.contains("Hello &lt;world&gt;"))
  // 2026-12-28T09:00+09:00 is 2026-12-28T00:00Z, a Monday.
  assert_true(rss.contains("Mon, 28 Dec 2026 00:00:00 GMT"))
  let atom = must(render_atom(feed, items))
  assert_true(atom.contains("<updated>2026-12-28T00:00:00Z</updated>"))
  assert_true(atom.contains("First &amp; foremost"))
  let relative = [
    feed_item(
      title="X",
      link="/posts/x",
      published=Some("2026-12-28T00:00:00Z"),
    ),
  ]
  assert_true(render_rss(feed, relative) is Err(_))
  assert_true(render_atom(feed, relative) is Err(_))
  assert_true(feed_decl(title="X", link="/relative") is Err(_))
}
