///|
/// Conformance vectors RV-01..RV-06 from .local/spec/VECTORS.md.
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
fn make_request(
  method : @core.Method,
  path : String,
  headers~ : Array[(String, String)] = [],
) -> @core.Request {
  must(
    @core.Request::new(
      method~,
      path~,
      headers=@core.Headers::new(headers),
    ),
  )
}

///|
fn context() -> @backend.DispatchContext {
  @backend.dispatch_context(now_ms=1000L)
}

///|
fn json_endpoint(
  method : @core.Method,
  path : String,
) -> @backend.Endpoint {
  must(
    @backend.endpoint(
      method~,
      path~,
      input=@backend.no_input(),
      output=@backend.OutputDecl::JsonOutput(
        must(
          @validation.object_schema([
            ("ok", @validation.boolean_schema()),
          ]),
        ),
      ),
      auth=@backend.AuthDecl::Public,
      handler=fn(_) {
        @backend.json_response(obj([("ok", @json.Json::boolean(true))]))
      },
    ),
  )
}

///|
fn text_page(
  path : String,
  navigation~ : @frontend.NavigationMode = @frontend.NavigationMode::DocumentNavigation,
  cache~ : @frontend.PageCacheDecl? = None,
) -> @frontend.PageDecl {
  must(
    @frontend.page_decl(
      path~,
      render_mode=@frontend.RenderMode::ServerRender,
      navigation~,
      load=fn(_) { @frontend.props_result(obj([])) },
      render=fn(_) { Ok(@frontend.text("page " + path)) },
      cache~,
    ),
  )
}

///|
fn sample_app(middleware_seen : @ref.Ref[Array[String]]) -> App {
  let router = must(
    @backend.Router::new([json_endpoint(@core.Method::Get, "/api/ping")]),
  )
  let front = must(
    @frontend.frontend(pages=[
      text_page("/about"),
      text_page(
        "/swap",
        navigation=@frontend.NavigationMode::SwapNavigation,
      ),
    ]),
  )
  let resolver = must(
    @frontend.static_resolver(
      source=fn(path) {
        match path {
          "/robots.txt" =>
            Some(@frontend.static_file(@utf8.encode("User-agent: *")))
          "/swap" => Some(@frontend.static_file(@utf8.encode("static swap")))
          _ => None
        }
      },
    ),
  )
  let builder = app_builder()
  ignore(must(builder.router(router)))
  ignore(must(builder.frontend(front)))
  ignore(must(builder.static_files(resolver)))
  ignore(
    must(
      builder.health(
        must(@backend.health_decl(liveness_path=Some("/healthz"))),
      ),
    ),
  )
  builder.middleware(async fn(request, next) {
    middleware_seen.val.push(request.path)
    let response = next()
    let headers = response.headers.entries()
    headers.push(("x-middleware", "seen"))
    must(
      @core.Response::new(
        status=response.status,
        headers=@core.Headers::new(headers),
        body=response.body,
      ),
    )
  })
  must(builder.build())
}

///|
async test "RV-01 health, endpoint, static, middleware, page order" {
  let seen = @ref.Ref([])
  let app = sample_app(seen)
  let health = app.dispatch(
    make_request(@core.Method::Get, "/healthz"),
    context(),
  )
  assert_eq(health.status, 200)
  let endpoint = app.dispatch(
    make_request(@core.Method::Get, "/api/ping"),
    context(),
  )
  assert_eq(endpoint.status, 200)
  // Middleware sees neither health nor endpoint responses.
  assert_eq(endpoint.headers.get("x-middleware"), None)
  assert_eq(seen.val.length(), 0)
  let static_file = app.dispatch(
    make_request(@core.Method::Get, "/robots.txt"),
    context(),
  )
  assert_eq(static_file.headers.get("x-middleware"), Some("seen"))
  let page = app.dispatch(
    make_request(@core.Method::Get, "/about"),
    context(),
  )
  assert_eq(page.status, 200)
  assert_true(page.body_text().contains("page /about"))
  assert_eq(page.headers.get("x-middleware"), Some("seen"))
}

///|
async test "RV-02 bound path unbound method is JSON 404, unbound falls through" {
  let seen = @ref.Ref([])
  let app = sample_app(seen)
  let unbound_method = app.dispatch(
    make_request(@core.Method::Post, "/api/ping"),
    context(),
  )
  assert_eq(unbound_method.status, 404)
  assert_true(unbound_method.body_text().contains("not_found"))
  // The page at /about still answers: its path is not endpoint-bound.
  let page = app.dispatch(
    make_request(@core.Method::Get, "/about"),
    context(),
  )
  assert_eq(page.status, 200)
  let missing = app.dispatch(
    make_request(@core.Method::Get, "/nowhere"),
    context(),
  )
  assert_eq(missing.status, 404)
  assert_true(missing.body_text().contains("not_found"))
}

///|
async test "RV-03 swap request suppresses the static file at the same path" {
  let seen = @ref.Ref([])
  let app = sample_app(seen)
  let plain = app.dispatch(
    make_request(@core.Method::Get, "/swap"),
    context(),
  )
  assert_true(plain.body_text().contains("static swap"))
  let swapped = app.dispatch(
    make_request(
      @core.Method::Get,
      "/swap",
      headers=[("x-kamski-swap", "1"), ("x-kamski-layout", "")],
    ),
    context(),
  )
  assert_false(swapped.body_text().contains("static swap"))
  assert_eq(swapped.headers.get("x-kamski-swap"), Some("fragment"))
}

///|
async test "RV-04 middleware order, next once, short-circuit, panic" {
  let order = @ref.Ref([])
  let builder = app_builder()
  ignore(
    must(
      builder.frontend(
        must(@frontend.frontend(pages=[text_page("/about")])),
      ),
    ),
  )
  builder.middleware(async fn(_, next) {
    order.val.push("outer-in")
    let first = next()
    let second = next()
    assert_eq(first.status, second.status)
    order.val.push("outer-out")
    first
  })
  builder.middleware(async fn(_, next) {
    order.val.push("inner-in")
    let response = next()
    order.val.push("inner-out")
    response
  })
  let app = must(builder.build())
  let response = app.dispatch(
    make_request(@core.Method::Get, "/about"),
    context(),
  )
  assert_eq(response.status, 200)
  assert_eq(
    order.val,
    ["outer-in", "inner-in", "inner-out", "outer-out"],
  )
  // Short-circuit: downstream never runs.
  let short_builder = app_builder()
  ignore(
    must(
      short_builder.frontend(
        must(@frontend.frontend(pages=[text_page("/about")])),
      ),
    ),
  )
  short_builder.middleware(async fn(_, _) {
    @core.Response::error_json(403, "forbidden")
  })
  let short_app = must(short_builder.build())
  let refused = short_app.dispatch(
    make_request(@core.Method::Get, "/about"),
    context(),
  )
  assert_eq(refused.status, 403)
  // A panicking inner middleware becomes a plain 500 the outer one
  // can replace.
  let panic_builder = app_builder()
  ignore(
    must(
      panic_builder.frontend(
        must(@frontend.frontend(pages=[text_page("/about")])),
      ),
    ),
  )
  panic_builder.middleware(async fn(_, next) {
    let response = next()
    if response.status == 500 {
      @core.Response::error_json(503, "maintenance")
    } else {
      response
    }
  })
  panic_builder.middleware(async fn(_, _) {
    @backend.raise_failure("boom")
  })
  let panic_app = must(panic_builder.build())
  let replaced = panic_app.dispatch(
    make_request(@core.Method::Get, "/about"),
    context(),
  )
  assert_eq(replaced.status, 503)
}

///|
test "RV-05 unpaired cache, health/page collision, site mismatch fail" {
  // Cache-declared page without a store.
  let cache_builder = app_builder()
  ignore(
    must(
      cache_builder.frontend(
        must(
          @frontend.frontend(pages=[
            text_page(
              "/cached",
              cache=Some(
                must(@frontend.page_cache_decl(ttl_seconds=60L)),
              ),
            ),
          ]),
        ),
      ),
    ),
  )
  assert_true(cache_builder.build() is Err(_))
  // Store without cache-declared pages.
  let store = must(@stores.MemoryStore::new())
  let store_builder = app_builder()
  ignore(
    must(
      store_builder.frontend(
        must(@frontend.frontend(pages=[text_page("/about")])),
      ),
    ),
  )
  ignore(must(store_builder.page_cache(store)))
  assert_true(store_builder.build() is Err(_))
  // Health path matched by a page pattern.
  let health_builder = app_builder()
  ignore(
    must(
      health_builder.frontend(
        must(@frontend.frontend(pages=[text_page("/[slug]")])),
      ),
    ),
  )
  ignore(
    must(
      health_builder.health(
        must(@backend.health_decl(liveness_path=Some("/healthz"))),
      ),
    ),
  )
  assert_true(health_builder.build() is Err(_))
  // Site that does not reach the prebuilt frontend.
  let site = must(@core.SiteOrigin::parse("https://example.com"))
  let other_site = must(@core.SiteOrigin::parse("https://other.example"))
  let site_builder = app_builder()
  ignore(
    must(
      site_builder.frontend(
        must(
          @frontend.frontend(
            pages=[text_page("/about")],
            site=Some(other_site),
          ),
        ),
      ),
    ),
  )
  ignore(must(site_builder.site(site)))
  assert_true(site_builder.build() is Err(_))
}
