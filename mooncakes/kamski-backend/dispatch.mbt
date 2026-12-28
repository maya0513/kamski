/// Dispatch (B-46). The stage order is fixed: request id, health,
/// route match, CORS preflight, actual-request CORS allowlist, body
/// size (the only pre-auth check), webhook verify, socket upgrade,
/// requirements, media type, input validation, idempotency replay,
/// rate limit gate, idempotency claim, handler, output validation,
/// accounting, stamping. Requirement cookies ride every response
/// from the requirement stage on, before the handler's own cookies.

///|
priv struct DispatchState {
  router : Router
  request : @core.Request
  ctx : DispatchContext
  request_id : String?
  client_ip : String?
  cookies : Array[String]
  mut cors_decl : CorsDecl?
  mut cors_origin : String?
  mut endpoint_label : String?
}

///|
fn report_error(
  state : DispatchState,
  kind : String,
  message : String,
  status : Int32,
) -> Unit {
  match state.router.on_error {
    Some(on_error) =>
      on_error({
        kind,
        message,
        method: state.request.method.to_string(),
        path: state.request.path,
        status,
      }) catch {
        _ => ()
      }
    None => ()
  }
}

///|
/// Stamps a response: requirement cookies before handler cookies,
/// CORS headers for an allowed actual request, and the request id.
fn finalize(state : DispatchState, response : @core.Response) -> @core.Response {
  let entries : Array[(String, String)] = []
  let handler_cookies : Array[(String, String)] = []
  for entry in response.headers.entries() {
    if entry.0 == "set-cookie" {
      handler_cookies.push(entry)
    } else {
      entries.push(entry)
    }
  }
  for cookie in state.cookies {
    entries.push(("set-cookie", cookie))
  }
  for entry in handler_cookies {
    entries.push(entry)
  }
  match (state.cors_decl, state.cors_origin) {
    (Some(declared), Some(origin)) => {
      entries.push(("access-control-allow-origin", origin))
      entries.push(("vary", "Origin"))
      if declared.credentials {
        entries.push(("access-control-allow-credentials", "true"))
      }
      if !declared.expose_headers.is_empty() {
        entries.push(
          ("access-control-expose-headers", declared.expose_headers.join(", ")),
        )
      }
    }
    _ => ()
  }
  match state.request_id {
    Some(id) => entries.push(("x-request-id", id))
    None => ()
  }
  match
    @core.Response::new(
      status=response.status,
      headers=@core.Headers::new(entries),
      body=response.body,
    ) {
    Ok(stamped) => stamped
    Err(_) => response
  }
}

///|
fn error_response(
  state : DispatchState,
  status : Int32,
  code : String,
) -> @core.Response {
  finalize(state, @core.Response::error_json(status, code))
}

///|
fn resolve_request_id(
  router : Router,
  request : @core.Request,
  ctx : DispatchContext,
) -> String? {
  match ctx.request_id {
    Some(id) => Some(id)
    None =>
      match router.request_id_policy {
        GenerateRequestId => Some(random_uuid())
        NoRequestId => None
        HeaderRequestId(name) =>
          match request.headers.get(name) {
            Some(value) if !value.is_empty() &&
              value.length() <= 128 &&
              !has_control(value) => Some(value)
            _ => Some(random_uuid())
          }
      }
  }
}

///|
fn resolve_client_ip(
  router : Router,
  request : @core.Request,
  ctx : DispatchContext,
) -> String? {
  match ctx.client_ip {
    Some(ip) => Some(ip)
    None =>
      match router.transport.ip_source {
        ForwardedHeader(name) =>
          match request.headers.get(name) {
            Some(value) => {
              let first = trim(split_char(value, ',')[0])
              if first.is_empty() {
                None
              } else {
                Some(first)
              }
            }
            None => None
          }
        _ => None
      }
  }
}

///|
/// Bucket form of a client IP: IPv6 aggregated to its /64, IPv4 as
/// itself, anything else not an IP (B-18).
pub fn normalize_ip(ip : String) -> String? {
  if ip.contains(":") {
    normalize_ipv6(ip)
  } else {
    let parts = split_char(ip, '.')
    if parts.length() != 4 {
      return None
    }
    for part in parts {
      match parse_port(part) {
        Some(value) if value <= 255 && part == "\{value}" => ()
        _ => if part != "0" { return None }
      }
    }
    Some(ip)
  }
}

///|
fn normalize_ipv6(ip : String) -> String? {
  match split_ipv6(ip) {
    Some(halves) => {
      let groups : Array[String] = []
      for i in 0..<4 {
        groups.push(halves[i])
      }
      Some(groups.join(":") + "::/64")
    }
    None => None
  }
}

///|
fn split_ipv6(ip : String) -> Array[String]? {
  if ip.contains("%") {
    return None
  }
  let double = ip.find("::")
  let (left, right) = match double {
    Some(at) => (ip[0:at].to_owned(), ip[at + 2:].to_owned())
    None => (ip, "")
  }
  let left_groups = if left.is_empty() { [] } else { split_char(left, ':') }
  let right_groups = if right.is_empty() { [] } else { split_char(right, ':') }
  if double is None && left_groups.length() != 8 {
    return None
  }
  if left_groups.length() + right_groups.length() > 8 {
    return None
  }
  let groups : Array[String] = []
  for group in left_groups {
    match normalize_ipv6_group(group) {
      Some(normalized) => groups.push(normalized)
      None => return None
    }
  }
  for _ in 0..<(8 - left_groups.length() - right_groups.length()) {
    groups.push("0")
  }
  for group in right_groups {
    match normalize_ipv6_group(group) {
      Some(normalized) => groups.push(normalized)
      None => return None
    }
  }
  if groups.length() != 8 {
    return None
  }
  Some(groups)
}

///|
fn normalize_ipv6_group(group : String) -> String? {
  if group.is_empty() ||
    group.length() > 4 ||
    !group.all(fn(c) { c.is_ascii_hexdigit() }) {
    return None
  }
  let lowered = group.to_lower()
  let mut start = 0
  while start < lowered.length() - 1 && lowered[start:start + 1] == "0" {
    start += 1
  }
  Some(lowered[start:].to_owned())
}

///|
fn derived_allow_headers(endpoint : Endpoint) -> Array[String] {
  let headers : Array[String] = []
  match endpoint.input.headers {
    Some(schema) =>
      for (name, _) in object_fields(schema).unwrap_or([]) {
        headers.push(name.to_lower())
      }
    None => ()
  }
  if endpoint.input.body_kind != NoBody {
    headers.push("content-type")
  }
  if endpoint.idempotency is Some(_) {
    headers.push("idempotency-key")
  }
  headers
}

///|
fn cors_origin_allowed(declared : CorsDecl, origin : String) -> String? {
  if declared.origins.contains("*") {
    return Some("*")
  }
  match parse_origin(origin) {
    Some(parsed) =>
      if declared.origins.contains(parsed.to_string()) {
        Some(parsed.to_string())
      } else {
        None
      }
    None => None
  }
}

///|
fn is_same_origin(state : DispatchState, origin : String) -> Bool {
  match parse_origin(origin) {
    Some(parsed) => {
      match state.router.site {
        Some(site) if site.to_string() == parsed.to_string() => return true
        _ => ()
      }
      match state.request.headers.get_all("host") {
        [host] =>
          match parse_authority(parsed.scheme, host) {
            Some(authority) =>
              authority.host == parsed.host &&
              authority.effective_port() == parsed.effective_port()
            None => false
          }
        _ => false
      }
    }
    None => false
  }
}
