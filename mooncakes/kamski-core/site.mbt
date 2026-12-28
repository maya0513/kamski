///|
/// The site origin type (SPEC B-34, R-04). One declaration, in core,
/// so backend, frontend, and i18n cannot drift into three spellings.
/// An origin is scheme + host + optional port only: a path prefix is
/// a declaration error, and the origin is never derived from a Host
/// header. Without a declared site, asking for an absolute URL is an
/// error rather than a fabricated relative URL.
pub struct SiteOrigin {
  origin : String
}

///|
fn host_ok(host : String) -> Bool {
  if host.is_empty() {
    return false
  }
  if host.has_prefix("[") && host.has_suffix("]") {
    // IPv6 literal: hex digits, colons, and dots (v4 tail) only.
    let inner = host[1:host.length() - 1].to_owned()
    return !inner.is_empty() &&
      inner.contains(":") &&
      inner.all(fn(c) { c.is_ascii_hexdigit() || c == ':' || c == '.' })
  }
  let labels = split_char(host, '.')
  for label in labels {
    if label.is_empty() || label.length() > 63 {
      return false
    }
    let chars = label.to_array()
    if chars[0] == '-' || chars[chars.length() - 1] == '-' {
      return false
    }
    if !label.all(fn(c) {
        c.is_ascii_alphabetic() || c.is_ascii_digit() || c == '-'
      }) {
      return false
    }
  }
  true
}

///|
/// Parses and canonicalizes a serialized http/https origin: scheme
/// and host lowercased, a default port dropped.
pub fn SiteOrigin::parse(
  text : String,
) -> Result[SiteOrigin, @validation.DeclarationError] {
  let location = "site origin"
  let lowered = text.to_lower()
  let (scheme, rest) = if lowered.has_prefix("https://") {
    ("https", text[8:].to_owned())
  } else if lowered.has_prefix("http://") {
    ("http", text[7:].to_owned())
  } else {
    return Err(
      decl_error(
        "invalid_site_origin",
        location,
        "\{text} is not an http or https origin",
        "declare the site like https://example.com",
      ),
    )
  }
  if rest.contains("/") ||
    rest.contains("?") ||
    rest.contains("#") ||
    rest.contains("@") {
    return Err(
      decl_error(
        "invalid_site_origin",
        location,
        "\{text} carries a path, query, fragment, or userinfo; " +
        "path-prefix deployment is not supported",
        "declare only the origin, like https://example.com",
      ),
    )
  }
  let (host, port) = if rest.has_prefix("[") {
    match rest.find("]") {
      Some(close) => {
        let host = rest[0:close + 1].to_owned()
        let tail = rest[close + 1:].to_owned()
        if tail.is_empty() {
          (host, None)
        } else if tail.has_prefix(":") {
          (host, Some(tail[1:].to_owned()))
        } else {
          return Err(
            decl_error(
              "invalid_site_origin",
              location,
              "\{text} is not a serialized origin",
              "declare the site like https://example.com",
            ),
          )
        }
      }
      None =>
        return Err(
          decl_error(
            "invalid_site_origin",
            location,
            "\{text} has an unterminated IPv6 host",
            "declare the site like https://example.com",
          ),
        )
    }
  } else {
    match rest.find(":") {
      Some(at) => (rest[0:at].to_owned(), Some(rest[at + 1:].to_owned()))
      None => (rest, None)
    }
  }
  if !host_ok(host.to_lower()) {
    return Err(
      decl_error(
        "invalid_site_origin",
        location,
        "host \{host} is not a valid host name",
        "declare the site like https://example.com",
      ),
    )
  }
  let port_suffix = match port {
    None => ""
    Some(digits) => {
      if digits.is_empty() || !digits.all(fn(c) { c.is_ascii_digit() }) {
        return Err(
          decl_error(
            "invalid_site_origin",
            location,
            "port \{digits} is not a number",
            "declare the site like https://example.com:8443",
          ),
        )
      }
      let mut value = 0
      for c in digits.to_array() {
        value = value * 10 + (c.to_int() - '0'.to_int())
        if value > 65535 {
          return Err(
            decl_error(
              "invalid_site_origin",
              location,
              "port \{digits} is out of range",
              "declare a port between 1 and 65535",
            ),
          )
        }
      }
      if value < 1 {
        return Err(
          decl_error(
            "invalid_site_origin",
            location,
            "port \{digits} is out of range",
            "declare a port between 1 and 65535",
          ),
        )
      }
      let is_default = (scheme == "https" && value == 443) ||
        (scheme == "http" && value == 80)
      if is_default {
        ""
      } else {
        ":\{value}"
      }
    }
  }
  Ok({ origin: "\{scheme}://\{host.to_lower()}\{port_suffix}", })
}

///|
pub fn SiteOrigin::to_string(self : SiteOrigin) -> String {
  self.origin
}

///|
/// Joins the origin with an absolute path (SPEC B-34).
pub fn SiteOrigin::absolute_url(
  self : SiteOrigin,
  path : String,
) -> Result[String, @validation.DeclarationError] {
  if !path.has_prefix("/") || path.has_prefix("//") {
    return Err(
      decl_error(
        "invalid_site_path",
        "site url",
        "path \{path} is not an absolute path",
        "pass a path starting with a single /",
      ),
    )
  }
  Ok(self.origin + path)
}

///|
/// Absolute URL from an optional site. No site is an error: a
/// relative URL is never fabricated in its place (SPEC B-34).
pub fn absolute_site_url(
  site : SiteOrigin?,
  path : String,
) -> Result[String, @validation.DeclarationError] {
  match site {
    Some(origin) => origin.absolute_url(path)
    None =>
      Err(
        decl_error(
          "missing_site_origin", "site url", "an absolute URL was requested but no site origin is declared",
          "declare the site origin; it is never derived from the Host header",
        ),
      )
  }
}

///|
/// Resolves the effective site origin: a set override environment
/// value wins, otherwise the declared site stands (SPEC B-34).
/// Sitemap and canonical URLs keep using the declared site; that
/// choice stays with the caller holding both values.
pub fn resolve_site_origin(
  declared : SiteOrigin?,
  override_value : String?,
) -> Result[SiteOrigin?, @validation.DeclarationError] {
  match override_value {
    Some(text) => SiteOrigin::parse(text).map(fn(origin) { Some(origin) })
    None => Ok(declared)
  }
}
