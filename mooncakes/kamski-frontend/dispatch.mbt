///|
/// Frontend dispatch (SPEC F-17, F-20, F-22, F-36): request to
/// response for pages alone. Swap and spa protocols answer fragments
/// or JSON only when the target declaration and, for swap, the exact
/// layout scope match; anything else is a full document that says
/// so. The page cache serves only document responses for cache-
/// declared server pages, and a nonce source makes the cache inert.
priv enum RequestMode {
  DocumentMode
  SwapMode
  SpaMode
}

///|
fn request_mode(request : @core.Request) -> RequestMode {
  if request.headers.get("x-kamski-swap") == Some("1") {
    SwapMode
  } else if request.headers.get("x-kamski-spa") == Some("1") {
    SpaMode
  } else {
    DocumentMode
  }
}

///|
fn mode_headers(mode : RequestMode, full : Bool) -> Array[(String, String)] {
  match mode {
    DocumentMode => []
    SwapMode =>
      [
        ("x-kamski-swap", if full { "full" } else { "fragment" }),
        ("vary", "x-kamski-swap, x-kamski-layout"),
      ]
    SpaMode =>
      [
        ("x-kamski-spa", if full { "full" } else { "spa" }),
        ("vary", "x-kamski-spa"),
      ]
  }
}

///|
fn valid_nonce(nonce : String) -> Bool {
  !nonce.is_empty() &&
  nonce.length() <= 128 &&
  nonce.all(fn(c) {
    (c.is_ascii_alphabetic() || c.is_ascii_digit()) ||
    c == '+' ||
    c == '/' ||
    c == '=' ||
    c == '-' ||
    c == '_'
  })
}

///|
/// Dispatches one request to the page registry.
pub async fn Frontend::dispatch(
  self : Frontend,
  request : @core.Request,
  context : FrontendContext,
) -> @core.Response {
  let response = self.dispatch_inner(request, context)
  if request.method == @core.Method::Head {
    head_response(response)
  } else {
    response
  }
}

///|
async fn Frontend::dispatch_inner(
  self : Frontend,
  request : @core.Request,
  context : FrontendContext,
) -> @core.Response {
  let mode = request_mode(request)
  let nonce = match self.nonce_source {
    Some(source) => {
      let minted = source() catch { _ => return plain_error_response(500) }
      if !valid_nonce(minted) {
        return plain_error_response(500)
      }
      Some(minted)
    }
    None => None
  }
  if request.method != @core.Method::Get && request.method != @core.Method::Head {
    return append_headers(plain_error_response(404), mode_headers(mode, true))
  }
  let table : @core.Router[PageDecl] = @core.Router::new()
  for page in self.pages {
    table.add(page.pattern, page)
  }
  let (page, route_match) = match table.match_path(request.path) {
    Some(pair) => pair
    None =>
      return error_response(
        self,
        404,
        request.path,
        nonce,
        mode_headers(mode, true),
      )
  }
  let params = route_match.params()
  // Page cache lookup, before load, for document responses only.
  let cache_active = page.cache is Some(_) &&
    self.cache is Some(_) &&
    mode is DocumentMode &&
    nonce is None &&
    !cache_bypassed(request)
  let cache_decl = page.cache
  let key = match cache_decl {
    Some(decl) => cache_key(request.path, decl.vary, request.headers)
    None => ""
  }
  if cache_active {
    let backend = self.cache.unwrap()
    match backend.get(key, context.now_ms) {
      Ok(Some(cached)) => {
        let headers = cached.headers.copy()
        let age_seconds = (context.now_ms - cached.stored_at_ms) / 1000L
        headers.push(
          ("age", "\{if age_seconds < 0L { 0L } else { age_seconds }}"),
        )
        headers.push(("x-kamski-cache", "hit"))
        match
          @core.Response::new(
            status=cached.status,
            headers=@core.Headers::new(headers),
            body=cached.body,
          ) {
          Ok(response) => return response
          Err(_) => ()
        }
      }
      _ => ()
    }
  }
  let outcome = run_load(page, params, request)
  let (props, dynamic_tags) = match outcome {
    LoadedProps(props, tags) => (props, tags)
    LoadNotFound =>
      match mode {
        DocumentMode =>
          return error_response(
            self,
            404,
            request.path,
            nonce,
            mode_headers(mode, true),
          )
        SwapMode | SpaMode =>
          return append_headers(
            plain_error_response(404),
            mode_headers(mode, true),
          )
      }
    LoadRedirect(location, status) => {
      if ![301, 302, 303, 307, 308].contains(status) ||
        location.is_empty() ||
        location.any(fn(c) { c.is_control() }) {
        return error_response(
          self,
          500,
          request.path,
          nonce,
          mode_headers(mode, true),
        )
      }
      match
        @core.Response::new(
          status~,
          headers=@core.Headers::new([("location", location)]),
          body=b"",
        ) {
        Ok(response) =>
          return append_headers(response, mode_headers(mode, true))
        Err(_) =>
          return error_response(
            self,
            500,
            request.path,
            nonce,
            mode_headers(mode, true),
          )
      }
    }
    LoadFailed(_) =>
      return error_response(
        self,
        500,
        request.path,
        nonce,
        mode_headers(mode, true),
      )
  }
  // Snapshot tag generations after load, before render (S-09).
  let mut snapshot : CacheSnapshot? = None
  let mut tags : Array[String] = []
  if cache_active {
    let decl = cache_decl.unwrap()
    match expand_tags(decl, params, dynamic_tags) {
      Ok(expanded) => tags = expanded
      Err(_) =>
        return error_response(
          self,
          500,
          request.path,
          nonce,
          mode_headers(mode, true),
        )
    }
    match self.cache.unwrap().snapshot(tags) {
      Ok(taken) => snapshot = Some(taken)
      Err(_) => snapshot = None
    }
  }
  let rendered = match run_render(self, page, params, props, request.path) {
    Ok(rendered) => rendered
    Err(_) =>
      return error_response(
        self,
        500,
        request.path,
        nonce,
        mode_headers(mode, true),
      )
  }
  // Spa protocol: JSON for a spa-declared client page only.
  if mode is SpaMode && page.navigation == SpaNavigation {
    let body = @validation.json_object([
      ("kind", @json.Json::string("spa")),
      ("props", @validation.clone_json(props)),
      (
        "title",
        match rendered.head.title {
          Some(title) => @json.Json::string(title)
          None => @json.Json::null()
        },
      ),
      (
        "layout",
        @json.Json::array(page.layouts.map(fn(id) { @json.Json::string(id) })),
      ),
      ("path", @json.Json::string(request.path)),
    ])
    let response = @core.Response::json(200, body)
    let headers = mode_headers(mode, false)
    headers.push(("x-kamski-layout", page.layouts.join(",")))
    return append_headers(response, headers)
  }
  // Swap protocol: fragment only on exact layout scope match.
  if mode is SwapMode && page.navigation == SwapNavigation {
    let scope = request.headers.get("x-kamski-layout").unwrap_or("")
    if scope == page.layouts.join(",") {
      let assets = match
        island_asset_tags(self.islands, rendered.content, nonce) {
        Ok(tags) => tags
        Err(_) =>
          return error_response(
            self,
            500,
            request.path,
            nonce,
            mode_headers(mode, true),
          )
      }
      let fragment = "<template data-kamski-swap-head>" +
        render_head(rendered.head) +
        "</template>" +
        render_html_with_nonce(rendered.content, nonce) +
        assets
      let headers = mode_headers(mode, false)
      return html_response(self, 200, fragment, page.layouts, nonce, headers)
    }
  }
  let document = match
    assemble_document(
      self,
      Some(page),
      rendered.head,
      rendered.wrapped,
      Some(props),
      nonce,
    ) {
    Ok(document) => document
    Err(_) =>
      return error_response(
        self,
        500,
        request.path,
        nonce,
        mode_headers(mode, true),
      )
  }
  let response = html_response(
    self,
    200,
    document,
    page.layouts,
    nonce,
    mode_headers(mode, true),
  )
  // Store only eligible document responses; a nonce response never
  // reaches here with cache_active, and cache_storable refuses it
  // again at the storage seam (F-36).
  if cache_active &&
    snapshot is Some(_) &&
    cache_storable(response, nonce is Some(_)) {
    let decl = cache_decl.unwrap()
    let cached : CachedPage = {
      status: response.status,
      headers: response.headers.entries(),
      body: response.body,
      stored_at_ms: context.now_ms,
      ttl_ms: decl.ttl_ms,
      tags,
    }
    let _ = self.cache
      .unwrap()
      .put(key, cached, snapshot.unwrap(), context.now_ms)
  }
  response
}
