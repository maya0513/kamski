/// Cookie rendering and parsing (B-51, A-01/A-02 shapes). The core
/// owns the Set-Cookie form: clearing is an empty value with
/// Max-Age=0, SameSite is Lax or Strict only, and a `__Host-` prefix
/// is only rendered when its conditions actually hold.

///|
#derive(Eq, Debug)
pub(all) enum SameSite {
  Lax
  Strict
}

///|
pub fn SameSite::to_string(self : SameSite) -> String {
  match self {
    Lax => "Lax"
    Strict => "Strict"
  }
}

///|
pub(all) struct CookieAttrs {
  path : String
  http_only : Bool
  same_site : SameSite
  secure : Bool
  max_age_seconds : Int64?
}

///|
pub fn cookie_attrs(
  path~ : String = "/",
  http_only~ : Bool = true,
  same_site~ : SameSite = Lax,
  secure~ : Bool = true,
  max_age_seconds~ : Int64? = None,
) -> CookieAttrs {
  { path, http_only, same_site, secure, max_age_seconds, }
}

///|
/// Validates a cookie name as an RFC 6265 token and checks the
/// `__Host-` prefix conditions against the attributes it will be
/// rendered with (A-02). A separator in the name is a declaration
/// error, never a silently mangled cookie.
pub fn check_cookie_name(
  name : String,
  attrs : CookieAttrs,
  location : String,
) -> Result[Unit, @validation.DeclarationError] {
  if !is_token(name) {
    return Err(
      decl_error(
        "invalid_cookie_name",
        location,
        "cookie name \{name} is not an RFC 6265 token",
        "use a token name without separators or whitespace",
      ),
    )
  }
  if name.has_prefix("__Host-") && !(attrs.secure && attrs.path == "/") {
    return Err(
      decl_error(
        "invalid_cookie_name",
        location,
        "cookie name \{name} uses the __Host- prefix but the cookie is not Secure with Path=/ and no Domain",
        "declare Secure and Path=/, or drop the __Host- prefix",
      ),
    )
  }
  if !attrs.path.has_prefix("/") ||
    has_control(attrs.path) ||
    attrs.path.contains(";") {
    return Err(
      decl_error(
        "invalid_cookie_path",
        location,
        "cookie path \{attrs.path} is not an absolute path",
        "declare an absolute cookie path like /",
      ),
    )
  }
  match attrs.max_age_seconds {
    Some(age) if age < 0L =>
      Err(
        decl_error(
          "invalid_cookie_max_age",
          location,
          "cookie Max-Age \{age} is negative",
          "declare a non-negative Max-Age in seconds",
        ),
      )
    _ => Ok(())
  }
}

///|
pub fn render_set_cookie(
  name : String,
  value : String,
  attrs : CookieAttrs,
) -> String {
  let mut rendered = name + "=" + value + "; Path=" + attrs.path
  if attrs.http_only {
    rendered += "; HttpOnly"
  }
  rendered += "; SameSite=" + attrs.same_site.to_string()
  if attrs.secure {
    rendered += "; Secure"
  }
  match attrs.max_age_seconds {
    Some(age) => rendered += "; Max-Age=\{age}"
    None => ()
  }
  rendered
}

///|
/// Clearing form: empty value plus Max-Age=0, same attributes (A-02).
pub fn render_clearing_cookie(name : String, attrs : CookieAttrs) -> String {
  render_set_cookie(name, "", { ..attrs, max_age_seconds: Some(0L), })
}

///|
/// Parses Cookie request headers into name/value pairs in arrival
/// order. Duplicates are preserved so callers can reject a duplicated
/// session cookie instead of picking one (A-03).
pub fn parse_cookie_headers(headers : @core.Headers) -> Array[(String, String)] {
  let pairs : Array[(String, String)] = []
  for header in headers.get_all("cookie") {
    for part in split_char(header, ';') {
      let piece = trim(part)
      match piece.find("=") {
        Some(at) if at > 0 => {
          let name = trim(piece[0:at].to_owned())
          let value = trim(piece[at + 1:].to_owned())
          if !name.is_empty() {
            pairs.push((name, value))
          }
        }
        _ => ()
      }
    }
  }
  pairs
}

///|
/// All values presented for one cookie name.
pub fn cookie_values(headers : @core.Headers, name : String) -> Array[String] {
  parse_cookie_headers(headers)
  .filter(fn(pair) { pair.0 == name })
  .map(fn(pair) { pair.1 })
}
