/// CORS preflight from the declaration alone (B-27).

///|
fn is_preflight(request : @core.Request) -> Bool {
  request.method == @core.Method::Options &&
  request.headers.get("origin") is Some(_) &&
  request.headers.get("access-control-request-method") is Some(_)
}

///|
fn preflight_response(
  state : DispatchState,
  candidates : Array[(Endpoint, @core.RouteMatch)],
) -> @core.Response {
  let request = state.request
  let origin = request.headers.get("origin").unwrap_or("")
  let requested_method = request.headers
    .get("access-control-request-method")
    .unwrap_or("")
    .to_upper()
  let target = find_in(candidates, fn(candidate) {
    candidate.0.method.to_string() == requested_method
  })
  let endpoint = match target {
    Some((endpoint, _)) => endpoint
    None => return error_response(state, 403, "cors_forbidden")
  }
  let declared = match endpoint.cors {
    Some(declared) => declared
    None => return error_response(state, 403, "cors_forbidden")
  }
  let stamp = match cors_origin_allowed(declared, origin) {
    Some(stamp) => stamp
    None => return error_response(state, 403, "cors_forbidden")
  }
  let allowed_headers = derived_allow_headers(endpoint)
  let requested_headers = match
    request.headers.get("access-control-request-headers") {
    Some(value) =>
      split_char(value, ',').map(fn(name) { trim(name).to_lower() })
    None => []
  }
  for name in requested_headers {
    if !allowed_headers.contains(name) {
      return error_response(state, 403, "cors_forbidden")
    }
  }
  let entries : Array[(String, String)] = [
    ("access-control-allow-origin", stamp),
    ("access-control-allow-methods", endpoint.method.to_string()),
    (
      "vary", "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
    ),
  ]
  if !allowed_headers.is_empty() {
    entries.push(("access-control-allow-headers", allowed_headers.join(", ")))
  }
  if declared.credentials {
    entries.push(("access-control-allow-credentials", "true"))
  }
  if declared.max_age_seconds > 0L {
    entries.push(("access-control-max-age", "\{declared.max_age_seconds}"))
  }
  match
    @core.Response::new(
      status=204,
      headers=@core.Headers::new(entries),
      body=b"",
    ) {
    Ok(response) => finalize(state, response)
    Err(_) => error_response(state, 500, "internal_error")
  }
}
