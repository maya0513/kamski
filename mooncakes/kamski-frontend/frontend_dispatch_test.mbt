///|
fn swap_frontend() -> Frontend {
  let layout = must(
    layout_decl(
      id="main",
      wrap=fn(content) {
        must(el("div", attrs=[attr("class", "layout")], children=[content]))
      },
    ),
  )
  let page = must(
    simple_page("/about", navigation=SwapNavigation, layouts=["main"]),
  )
  let document_page = must(simple_page("/plain"))
  let spa_page = must(
    simple_page(
      "/app",
      render_mode=ClientRender,
      navigation=SpaNavigation,
      client_script=Some("/assets/app.js"),
      layouts=["main"],
    ),
  )
  must(frontend(pages=[page, document_page, spa_page], layouts=[layout]))
}

///|
async test "FV-08 swap fragment only on exact layout scope match" {
  let front = swap_frontend()
  let fragment = front.dispatch(
    make_request(
      @core.Method::Get,
      "/about",
      headers=[
        ("x-kamski-swap", "1"),
        ("x-kamski-layout", "main"),
      ],
    ),
    frontend_context(now_ms=1000L),
  )
  assert_eq(fragment.status, 200)
  assert_eq(fragment.headers.get("x-kamski-swap"), Some("fragment"))
  assert_true(fragment.body_text().contains("data-kamski-swap-head"))
  assert_false(fragment.body_text().contains("class=\"layout\""))
  let mismatch = front.dispatch(
    make_request(
      @core.Method::Get,
      "/about",
      headers=[
        ("x-kamski-swap", "1"),
        ("x-kamski-layout", "other"),
      ],
    ),
    frontend_context(now_ms=1000L),
  )
  assert_eq(mismatch.headers.get("x-kamski-swap"), Some("full"))
  assert_true(mismatch.body_text().contains("<!DOCTYPE html>"))
  // A document page answers swap requests with a full document.
  let document = front.dispatch(
    make_request(
      @core.Method::Get,
      "/plain",
      headers=[("x-kamski-swap", "1"), ("x-kamski-layout", "")],
    ),
    frontend_context(now_ms=1000L),
  )
  assert_eq(document.headers.get("x-kamski-swap"), Some("full"))
  assert_eq(document.headers.get("x-kamski-layout"), Some(""))
}

///|
async test "FV-09 spa JSON, full fallback, POST 404, HEAD keeps length" {
  let front = swap_frontend()
  let spa = front.dispatch(
    make_request(
      @core.Method::Get,
      "/app",
      headers=[("x-kamski-spa", "1")],
    ),
    frontend_context(now_ms=1000L),
  )
  assert_eq(spa.status, 200)
  let body = @json.parse(spa.body_text())
  assert_eq(@validation.json_field(body, "kind"), Some(str("spa")))
  assert_eq(@validation.json_field(body, "path"), Some(str("/app")))
  // A server page answers spa requests with a full document.
  let full = front.dispatch(
    make_request(
      @core.Method::Get,
      "/about",
      headers=[("x-kamski-spa", "1")],
    ),
    frontend_context(now_ms=1000L),
  )
  assert_eq(full.headers.get("x-kamski-spa"), Some("full"))
  assert_true(full.body_text().contains("<!DOCTYPE html>"))
  let post = front.dispatch(
    make_request(@core.Method::Post, "/about"),
    frontend_context(now_ms=1000L),
  )
  assert_eq(post.status, 404)
  let get = front.dispatch(
    make_request(@core.Method::Get, "/about"),
    frontend_context(now_ms=1000L),
  )
  let head = front.dispatch(
    make_request(@core.Method::Head, "/about"),
    frontend_context(now_ms=1000L),
  )
  assert_eq(head.body.length(), 0)
  assert_eq(
    head.headers.get("content-length"),
    Some("\{get.body.length()}"),
  )
}

///|
test "FV-10 static resolver refuses traversal and dotfiles, sandboxes SVG" {
  let resolver = must(
    static_resolver(
      source=fn(path) {
        match path {
          "/robots.txt" => Some(static_file(@utf8.encode("User-agent: *")))
          "/logo.svg" =>
            Some(static_file(@utf8.encode("<svg></svg>")))
          "/app.js" =>
            Some(
              static_file(
                @utf8.encode("console.log(1)"),
                content_type=Some("Text/JavaScript; Charset=UTF-8"),
              ),
            )
          "/docs/index.html" => Some(static_file(@utf8.encode("<p>docs</p>")))
          _ => None
        }
      },
    ),
  )
  match resolver.resolve("/../secret") {
    StaticRejected => ()
    _ => abort("traversal must be rejected")
  }
  match resolver.resolve("/.env") {
    StaticRejected => ()
    _ => abort("dotfiles must be rejected")
  }
  match resolver.resolve("/%2e%2e/secret") {
    StaticRejected => ()
    _ => abort("encoded traversal must be rejected")
  }
  match resolver.resolve("/logo.svg") {
    StaticServed(response) =>
      assert_eq(
        response.headers.get("content-security-policy"),
        Some("sandbox"),
      )
    _ => abort("svg must be served")
  }
  match resolver.resolve("/app.js") {
    StaticServed(response) =>
      assert_eq(
        response.headers.get("content-type"),
        Some("text/javascript; charset=utf-8"),
      )
    _ => abort("app.js must be served")
  }
  match resolver.resolve("/docs") {
    StaticServed(response) =>
      assert_true(response.body_text().contains("docs"))
    _ => abort("directory index must be probed")
  }
  match resolver.resolve("/missing.txt") {
    StaticNotFound => ()
    _ => abort("missing files are not found")
  }
}

///|
test "FV-11 config refuses unknown keys at every level, input unmutated" {
  let input = obj([
    ("site", str("https://example.com")),
    ("lang", str("ja")),
    ("cloudflare", obj([])),
  ])
  let before = input.stringify()
  assert_true(parse_config(input) is Err(_))
  assert_eq(input.stringify(), before)
  let nested = obj([
    ("csp", obj([("directives", obj([])), ("images", obj([]))])),
  ])
  assert_true(parse_config(nested) is Err(_))
  let config = must(
    parse_config(
      obj([
        ("site", str("https://example.com")),
        ("title", str("Example")),
        ("swapNavigation", @json.Json::boolean(false)),
      ]),
    ),
  )
  assert_eq(config.lang, "en")
  assert_false(config.swap_navigation)
  assert_eq(config.routes_dir, "src/routes")
  assert_true(
    parse_config(obj([("site", str("https://example.com/blog"))])) is Err(_),
  )
}

///|
async test "FV-12 page cache hit, bump, bypass, and no set-cookie storage" {
  let cache = must(memory_page_cache())
  let renders = @ref.Ref(0)
  let page = must(
    page_decl(
      path="/cached",
      render_mode=ServerRender,
      load=fn(_) {
        renders.val += 1
        props_result(obj([]))
      },
      render=fn(_) { Ok(text("cached page")) },
      cache=Some(must(page_cache_decl(ttl_seconds=60L, tags=["page:cached"]))),
    ),
  )
  let front = must(frontend(pages=[page], cache=Some(cache)))
  let first = front.dispatch(
    make_request(@core.Method::Get, "/cached"),
    frontend_context(now_ms=1000L),
  )
  assert_eq(first.status, 200)
  let second = front.dispatch(
    make_request(@core.Method::Get, "/cached"),
    frontend_context(now_ms=31000L),
  )
  assert_eq(second.headers.get("x-kamski-cache"), Some("hit"))
  assert_eq(second.headers.get("age"), Some("30"))
  assert_eq(renders.val, 1)
  // A query string bypasses entirely.
  let _ = front.dispatch(
    make_request(@core.Method::Get, "/cached", query="x=1"),
    frontend_context(now_ms=62000L),
  )
  assert_eq(renders.val, 2)
  // A cookie bypasses too.
  let _ = front.dispatch(
    make_request(
      @core.Method::Get,
      "/cached",
      headers=[("cookie", "session=abc")],
    ),
    frontend_context(now_ms=63000L),
  )
  assert_eq(renders.val, 3)
  // Tag bump stales the entry.
  let _ = PageCacheBackend::bump(cache, "page:cached")
  let third = front.dispatch(
    make_request(@core.Method::Get, "/cached"),
    frontend_context(now_ms=64000L),
  )
  assert_eq(third.headers.get("x-kamski-cache"), None)
  assert_eq(renders.val, 4)
}

///|
async test "FV-13 nonce responses are never stored and always fresh" {
  let cache = must(memory_page_cache())
  let counter = @ref.Ref(0)
  let page = must(
    page_decl(
      path="/cached",
      render_mode=ServerRender,
      load=fn(_) { props_result(obj([])) },
      render=fn(_) { Ok(text("page")) },
      cache=Some(must(page_cache_decl(ttl_seconds=60L))),
    ),
  )
  let front = must(
    frontend(
      pages=[page],
      cache=Some(cache),
      nonce_source=Some(fn() {
        counter.val += 1
        "nonce\{counter.val}"
      }),
    ),
  )
  let first = front.dispatch(
    make_request(@core.Method::Get, "/cached"),
    frontend_context(now_ms=1000L),
  )
  let second = front.dispatch(
    make_request(@core.Method::Get, "/cached"),
    frontend_context(now_ms=2000L),
  )
  assert_true(
    first.headers
      .get("content-security-policy")
      .unwrap()
      .contains("'nonce-nonce1'"),
  )
  assert_true(
    second.headers
      .get("content-security-policy")
      .unwrap()
      .contains("'nonce-nonce2'"),
  )
  assert_eq(second.headers.get("x-kamski-cache"), None)
}
