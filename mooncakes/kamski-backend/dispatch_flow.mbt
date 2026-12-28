/// The dispatch stages after routing (B-46). Each stage either
/// answers or hands a narrower, more validated request to the next;
/// no stage invents a value an earlier stage failed to establish.

///|
pub async fn Router::dispatch(
  self : Router,
  request : @core.Request,
  ctx : DispatchContext,
) -> @core.Response {
  match dispatch_internal(self, request, ctx) {
    Some(response) => response
    None => {
      let state = make_state(self, request, ctx)
      let response = error_response(state, 404, "not_found")
      finish(state, response)
    }
  }
}

///|
/// Dispatch that falls through (None) when no endpoint binds the
/// path, for the integrated runtime (B-03, R-02). A bound path with
/// an unbound method still answers JSON 404 here.
pub async fn Router::dispatch_or_fallthrough(
  self : Router,
  request : @core.Request,
  ctx : DispatchContext,
) -> @core.Response? {
  dispatch_internal(self, request, ctx)
}

///|
fn make_state(
  router : Router,
  request : @core.Request,
  ctx : DispatchContext,
) -> DispatchState {
  {
    router,
    request,
    ctx,
    request_id: resolve_request_id(router, request, ctx),
    client_ip: resolve_client_ip(router, request, ctx),
    cookies: [],
    cors_decl: None,
    cors_origin: None,
    endpoint_label: None,
  }
}

///|
fn finish(state : DispatchState, response : @core.Response) -> @core.Response {
  match state.router.on_dispatch {
    Some(hook) =>
      hook({
        method: state.request.method.to_string(),
        path: state.request.path,
        status: response.status,
        request_id: state.request_id,
        endpoint: state.endpoint_label,
        now_ms: state.ctx.now_ms,
      }) catch {
        _ =>
          report_error(
            state,
            "hook_failed",
            "dispatch hook raised",
            response.status,
          )
      }
    None => ()
  }
  response
}

///|
async fn dispatch_internal(
  router : Router,
  request : @core.Request,
  ctx : DispatchContext,
) -> @core.Response? {
  let state = make_state(router, request, ctx)
  // Health answers before endpoints (B-38).
  match router.health {
    Some(health) if request.method == @core.Method::Get ||
      request.method == @core.Method::Head => {
      if health.liveness_path == Some(request.path) {
        return Some(finish(state, health_response(state, true)))
      }
      if health.readiness_path == Some(request.path) {
        let ready = match health.readiness {
          Some(check) =>
            check() catch {
              _ => {
                report_error(
                  state, "readiness_failed", "readiness check raised", 503,
                )
                false
              }
            }
          None => true
        }
        return Some(finish(state, health_response(state, ready)))
      }
    }
    _ => ()
  }
  // Route match by specificity; registration order breaks ties (B-02).
  let table : @core.Router[Endpoint] = @core.Router::new()
  for endpoint in router.endpoints {
    table.add(endpoint.pattern, endpoint)
  }
  let candidates = table.candidates(request.path)
  if candidates.is_empty() {
    return None
  }
  // CORS preflight is answered from the declaration alone (B-27).
  if is_preflight(request) {
    return Some(finish(state, preflight_response(state, candidates)))
  }
  let matched = find_in(candidates, fn(candidate) {
    candidate.0.method == request.method
  })
  let (endpoint, route_match) = match matched {
    Some(pair) => pair
    None => return Some(finish(state, error_response(state, 404, "not_found")))
  }
  state.endpoint_label = Some(
    endpoint.method.to_string() + " " + endpoint.pattern.source(),
  )
  // Actual-request CORS allowlist (B-28).
  match endpoint.cors {
    Some(declared) => {
      let origins = request.headers.get_all("origin")
      if origins.length() == 1 {
        let origin = origins[0]
        match cors_origin_allowed(declared, origin) {
          Some(stamp) => {
            state.cors_decl = Some(declared)
            state.cors_origin = Some(stamp)
          }
          None =>
            if !is_same_origin(state, origin) {
              return Some(
                finish(state, error_response(state, 403, "cors_forbidden")),
              )
            }
        }
      } else if origins.length() > 1 {
        return Some(finish(state, error_response(state, 403, "cors_forbidden")))
      }
    }
    None => ()
  }
  // Body size is the one check before authentication (B-46).
  if request.body.length().to_int64() > endpoint.max_body_bytes {
    return Some(finish(state, error_response(state, 413, "payload_too_large")))
  }
  // Webhook signature before media type (B-24).
  let mut webhook_body : @json.Json? = None
  match endpoint.webhook {
    Some(hook) =>
      match verify_webhook(state, endpoint, hook) {
        Ok(parsed) => webhook_body = Some(parsed)
        Err(response) => return Some(finish(state, response))
      }
    None => ()
  }
  // Socket upgrade shape before requirements (B-16).
  if endpoint.output is SocketOutput(_) {
    if !is_socket_upgrade(request) {
      return Some(finish(state, error_response(state, 426, "upgrade_required")))
    }
    let origins = request.headers.get_all("origin")
    if origins.length() == 1 && !is_same_origin(state, origins[0]) {
      return Some(finish(state, error_response(state, 403, "cors_forbidden")))
    }
    if origins.length() > 1 {
      return Some(finish(state, error_response(state, 403, "cors_forbidden")))
    }
  }
  // Requirements in declaration order; authentication precedes input
  // validation (B-46).
  let resolved = match resolve_requirements(state, endpoint) {
    Ok(resolved) => resolved
    Err(response) => return Some(finish(state, response))
  }
  // Media type and body parsing for non-webhook endpoints (B-07).
  let body_value = match webhook_body {
    Some(parsed) => parsed
    None =>
      match read_body(state, endpoint) {
        Ok(parsed) => parsed
        Err(response) => return Some(finish(state, response))
      }
  }
  // Input validation across all positions at once (B-10).
  let input = match validate_input(state, endpoint, route_match, body_value) {
    Ok(input) => input
    Err(response) => return Some(finish(state, response))
  }
  // Idempotency replay, rate limit gate, idempotency claim (B-46).
  let gate = match run_gates(state, endpoint, input, resolved) {
    Ok(gate) => gate
    Err(response) => return Some(finish(state, response))
  }
  // Handler, contained (B-12).
  let handler_ctx : HandlerContext = {
    request,
    params: input.params,
    query: input.query,
    headers: input.headers,
    body: input.body,
    raw_body: request.body,
    resolved,
    now_ms: ctx.now_ms,
    client_ip: state.client_ip,
    request_id: state.request_id,
  }
  let handler_result = Ok((endpoint.handler)(handler_ctx)) catch {
    error => Err(error)
  }
  let (response, outcome) = match handler_result {
    Err(error) => {
      report_error(state, "handler_failed", "\{error}", 500)
      (error_response(state, 500, "internal_error"), GateFailure)
    }
    Ok(handler_response) =>
      match render_handler_response(state, endpoint, handler_response) {
        Ok(rendered) => rendered
        Err(message) => {
          report_error(state, "response_validation_failed", message, 500)
          (error_response(state, 500, "internal_error"), GateFailure)
        }
      }
  }
  account_gates(state, endpoint, gate, outcome, response)
  Some(finish(state, response))
}

///|
fn health_response(state : DispatchState, ready : Bool) -> @core.Response {
  let status = if ready { 200 } else { 503 }
  let body = @validation.json_object([
    ("status", @json.Json::string(if ready { "ok" } else { "not_ready" })),
  ])
  let response = @core.Response::json(status, body)
  if state.request.method == @core.Method::Head {
    let entries = response.headers.entries()
    entries.push(("content-length", "\{response.body.length()}"))
    match
      @core.Response::new(
        status~,
        headers=@core.Headers::new(entries),
        body=b"",
      ) {
      Ok(head) => finalize(state, head)
      Err(_) => finalize(state, response)
    }
  } else {
    finalize(state, response)
  }
}

///|
async fn resolve_requirements(
  state : DispatchState,
  endpoint : Endpoint,
) -> Result[@core.Resolved[@json.Json], @core.Response] {
  let entries : Array[(@core.Requirement, @json.Json)] = []
  match endpoint.auth {
    Public => ()
    Requirements(runners) =>
      for runner in runners {
        let prior = match @core.Resolved::new(entries.copy()) {
          Ok(resolved) => resolved
          Err(error) => {
            report_error(state, "requirement_wiring", error.message(), 500)
            return Err(error_response(state, 500, "internal_error"))
          }
        }
        let context : RequirementContext = {
          request: state.request,
          now_ms: state.ctx.now_ms,
          resolved: prior,
          client_ip: state.client_ip,
        }
        let outcome = (runner.resolve)(context) catch {
          error => {
            report_error(
              state,
              "requirement_failed",
              "requirement \{runner.declaration.name} raised: \{error}",
              500,
            )
            return Err(error_response(state, 500, "internal_error"))
          }
        }
        match outcome {
          Ok(resolved_value) => {
            for cookie in resolved_value.set_cookies {
              state.cookies.push(cookie)
            }
            entries.push((runner.declaration, resolved_value.value))
          }
          Err(failure) => {
            for cookie in failure.set_cookies {
              state.cookies.push(cookie)
            }
            if failure.status < 400 ||
              failure.status > 599 ||
              failure.code.is_empty() ||
              has_control(failure.code) {
              report_error(
                state,
                "requirement_failed",
                "requirement \{runner.declaration.name} failed with invalid status \{failure.status} or code",
                500,
              )
              return Err(error_response(state, 500, "internal_error"))
            }
            return Err(error_response(state, failure.status, failure.code))
          }
        }
      }
  }
  match @core.Resolved::new(entries) {
    Ok(resolved) => Ok(resolved)
    Err(error) => {
      report_error(state, "requirement_wiring", error.message(), 500)
      Err(error_response(state, 500, "internal_error"))
    }
  }
}
