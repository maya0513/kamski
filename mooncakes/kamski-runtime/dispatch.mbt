///|
/// Integrated dispatch (SPEC R-02): health, then endpoints, then
/// static files, then middleware wrapping the static or page
/// response, then page rendering. A bound endpoint path answers
/// here including its JSON 404 for unbound methods; middleware
/// never sees health or endpoint responses. Swap and spa requests
/// suppress static files.
fn plain_500() -> @core.Response {
  match
    @core.Response::new(
      status=500,
      headers=@core.Headers::new([("content-type", "text/plain; charset=utf-8")]),
      body=@utf8.encode("Internal Server Error"),
    ) {
    Ok(response) => response
    Err(error) => abort(error.message())
  }
}

///|
async fn health_response(
  health : @backend.HealthDecl,
  request : @core.Request,
) -> @core.Response? {
  if request.method != @core.Method::Get &&
    request.method != @core.Method::Head {
    return None
  }
  let ready = if health.liveness_path == Some(request.path) {
    Some(true)
  } else if health.readiness_path == Some(request.path) {
    match health.readiness {
      Some(check) =>
        Some(check() catch { _ => false })
      None => Some(true)
    }
  } else {
    None
  }
  match ready {
    None => None
    Some(ready) => {
      let response = @core.Response::json(
        if ready { 200 } else { 503 },
        @validation.json_object([
          (
            "status",
            @json.Json::string(if ready { "ok" } else { "not_ready" }),
          ),
        ]),
      )
      if request.method == @core.Method::Head {
        let headers = response.headers.entries()
        headers.push(("content-length", "\{response.body.length()}"))
        match
          @core.Response::new(
            status=response.status,
            headers=@core.Headers::new(headers),
            body=b"",
          ) {
          Ok(head) => Some(head)
          Err(_) => Some(response)
        }
      } else {
        Some(response)
      }
    }
  }
}

///|
/// Dispatches one request through the whole app.
pub async fn App::dispatch(
  self : App,
  request : @core.Request,
  context : @backend.DispatchContext,
) -> @core.Response {
  // 1. Health, before endpoints.
  match self.health {
    Some(health) =>
      match health_response(health, request) {
        Some(response) => return response
        None => ()
      }
    None => ()
  }
  // 2. Endpoints. A bound path answers here; an unbound path falls
  // through. Middleware does not see these responses.
  match self.router {
    Some(router) =>
      match router.dispatch_or_fallthrough(request, context) {
        Some(response) => return response
        None => ()
      }
    None => ()
  }
  // 3. Static files, GET/HEAD only, suppressed for swap/spa.
  let swap_or_spa = request.headers.get("x-kamski-swap") == Some("1") ||
    request.headers.get("x-kamski-spa") == Some("1")
  let mut static_response : @core.Response? = None
  if !swap_or_spa &&
    (request.method == @core.Method::Get ||
      request.method == @core.Method::Head) {
    match self.static_files {
      Some(resolver) =>
        match resolver.resolve(request.path) {
          @frontend.StaticOutcome::StaticServed(response) =>
            static_response = Some(response)
          @frontend.StaticOutcome::StaticRejected =>
            static_response = Some(@core.Response::error_json(404, "not_found"))
          @frontend.StaticOutcome::StaticNotFound => ()
        }
      None => ()
    }
  }
  // 4/5. Middleware wraps the static response when there is one,
  // otherwise the page response.
  let downstream = async fn() -> @core.Response {
    match static_response {
      Some(response) => {
        if request.method == @core.Method::Head {
          let headers = response.headers.entries()
          if response.headers.get("content-length") is None {
            headers.push(("content-length", "\{response.body.length()}"))
          }
          match
            @core.Response::new(
              status=response.status,
              headers=@core.Headers::new(headers),
              body=b"",
            ) {
            Ok(head) => head
            Err(_) => response
          }
        } else {
          response
        }
      }
      None =>
        match self.front {
          Some(front) =>
            front.dispatch(
              request,
              @frontend.frontend_context(now_ms=context.now_ms),
            )
          None => @core.Response::error_json(404, "not_found")
        }
    }
  }
  run_middleware(self.middlewares, 0, request, downstream)
}

///|
/// Middleware in declaration order, outer first. Each next runs the
/// downstream at most once per request; calling it again returns
/// the same response. A middleware panic becomes a plain 500 that
/// outer middleware can still see and replace (R-06).
async fn run_middleware(
  middlewares : Array[Middleware],
  index : Int32,
  request : @core.Request,
  downstream : async () -> @core.Response,
) -> @core.Response {
  if index >= middlewares.length() {
    return downstream()
  }
  let called : @ref.Ref[@core.Response?] = @ref.Ref(None)
  let next = async fn() -> @core.Response {
    match called.val {
      Some(response) => response
      None => {
        let response = run_middleware(
          middlewares,
          index + 1,
          request,
          downstream,
        )
        called.val = Some(response)
        response
      }
    }
  }
  let middleware = middlewares[index]
  middleware(request, next) catch {
    _ => plain_500()
  }
}
