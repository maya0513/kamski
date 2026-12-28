/// Origin parsing shared by CORS (B-26..B-29) and the CSRF origin
/// check (A-09). An Origin is a serialized origin: scheme and
/// authority only, no path. Anything else is not an origin and
/// fails closed wherever it is checked.

///|
pub(all) struct OriginParts {
  scheme : String
  host : String
  port : Int32?
}

///|
pub fn OriginParts::effective_port(self : OriginParts) -> Int32 {
  match self.port {
    Some(port) => port
    None => if self.scheme == "https" { 443 } else { 80 }
  }
}

///|
/// Host comparison form: lowercase, one trailing dot ignored (A-09).
pub fn normalize_host(host : String) -> String {
  let lowered = host.to_lower()
  if lowered.has_suffix(".") && lowered.length() > 1 {
    lowered[0:lowered.length() - 1].to_owned()
  } else {
    lowered
  }
}

///|
pub fn parse_origin(text : String) -> OriginParts? {
  let lowered = text.to_lower()
  let (scheme, rest) = if lowered.has_prefix("https://") {
    ("https", text[8:].to_owned())
  } else if lowered.has_prefix("http://") {
    ("http", text[7:].to_owned())
  } else {
    return None
  }
  if rest.is_empty() ||
    rest.contains("/") ||
    rest.contains("?") ||
    rest.contains("#") ||
    rest.contains("@") ||
    has_control(rest) ||
    rest.contains(" ") {
    return None
  }
  parse_authority(scheme, rest)
}

///|
/// Parses an authority (host with optional port) under a scheme.
pub fn parse_authority(scheme : String, authority : String) -> OriginParts? {
  if authority.is_empty() ||
    has_control(authority) ||
    authority.contains(" ") ||
    authority.contains("/") {
    return None
  }
  if authority.has_prefix("[") {
    match authority.find("]") {
      Some(close) => {
        let host = authority[0:close + 1].to_owned()
        let tail = authority[close + 1:].to_owned()
        if tail.is_empty() {
          Some({ scheme, host: normalize_host(host), port: None, })
        } else if tail.has_prefix(":") {
          match parse_port(tail[1:].to_owned()) {
            Some(port) =>
              Some({ scheme, host: normalize_host(host), port: Some(port), })
            None => None
          }
        } else {
          None
        }
      }
      None => None
    }
  } else {
    match authority.find(":") {
      Some(at) => {
        let host = authority[0:at].to_owned()
        if host.is_empty() || host.contains(":") {
          return None
        }
        match parse_port(authority[at + 1:].to_owned()) {
          Some(port) =>
            Some({ scheme, host: normalize_host(host), port: Some(port), })
          None => None
        }
      }
      None => Some({ scheme, host: normalize_host(authority), port: None, })
    }
  }
}

///|
fn parse_port(text : String) -> Int32? {
  if text.is_empty() || !text.all(fn(c) { c.is_ascii_digit() }) {
    return None
  }
  let mut value = 0
  for c in text.to_array() {
    value = value * 10 + (c.to_int() - '0'.to_int())
    if value > 65535 {
      return None
    }
  }
  if value < 1 {
    None
  } else {
    Some(value)
  }
}

///|
/// The serialized form, default port dropped.
pub fn OriginParts::to_string(self : OriginParts) -> String {
  let default_port = if self.scheme == "https" { 443 } else { 80 }
  match self.port {
    Some(port) if port != default_port =>
      self.scheme + "://" + self.host + ":\{port}"
    _ => self.scheme + "://" + self.host
  }
}

///|
/// Whether an Origin header value names the same authority as a
/// Host header under the expected scheme (A-09). Missing, duplicated,
/// or malformed values are the caller's fail-closed case; this only
/// answers the comparison.
pub fn origin_matches_host(
  origin : String,
  host : String,
  expected_scheme : String,
) -> Bool {
  match (parse_origin(origin), parse_authority(expected_scheme, host)) {
    (Some(parsed), Some(authority)) =>
      parsed.scheme == expected_scheme &&
      parsed.host == authority.host &&
      parsed.effective_port() == authority.effective_port()
    _ => false
  }
}
