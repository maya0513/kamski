///|
/// The static file resolver (SPEC F-19). Transport supplies
/// path -> (bytes, content-type); the core owns MIME typing,
/// cache and header rules, the SVG sandbox, traversal refusal,
/// candidate probing order, and a bounded probe cache. A supplied
/// content-type is normalized and wins over the extension.
pub(all) struct StaticFile {
  bytes : Bytes
  content_type : String?
}

///|
pub fn static_file(bytes : Bytes, content_type~ : String? = None) -> StaticFile {
  { bytes, content_type, }
}

///|
pub(all) enum StaticOutcome {
  StaticServed(@core.Response)
  StaticNotFound
  StaticRejected
}

///|
/// One header rule. The pattern is an exact path or a splat pattern
/// ending in /*; a header value may carry the :splat placeholder.
/// A detach rule stops later rules from applying; withdrawal names
/// headers earlier rules or defaults set that this rule removes.
pub(all) struct StaticHeaderRule {
  pattern : String
  headers : Array[(String, String)]
  detach : Bool
  withdraw : Array[String]
}

///|
pub fn static_header_rule(
  pattern~ : String,
  headers~ : Array[(String, String)] = [],
  detach~ : Bool = false,
  withdraw~ : Array[String] = [],
) -> StaticHeaderRule {
  {
    pattern,
    headers: headers.copy(),
    detach,
    withdraw: withdraw.map(fn(name) { name.to_lower() }),
  }
}

///|
struct ProbeEntry {
  path : String
  candidate : String?
  bytes : Int64
  file : StaticFile?
}

///|
pub struct StaticResolver {
  source : (String) -> StaticFile? raise
  rules : Array[StaticHeaderRule]
  max_cache_bytes : Int64
  max_asset_bytes : Int64
  probe_cache : @ref.Ref[Array[ProbeEntry]]
}

///|
pub fn static_resolver(
  source~ : (String) -> StaticFile? raise,
  header_rules~ : Array[StaticHeaderRule] = [],
  max_cache_bytes~ : Int64 = 8L * 1024L * 1024L,
  max_asset_bytes~ : Int64 = 1024L * 1024L,
) -> Result[StaticResolver, @validation.DeclarationError] {
  if max_cache_bytes <= 0L || max_asset_bytes <= 0L {
    return Err(
      decl_error(
        "invalid_static_resolver",
        "static files",
        "cache and asset byte caps must be positive",
        "declare positive byte caps",
      ),
    )
  }
  for rule in header_rules {
    match check_header_rule(rule) {
      Ok(_) => ()
      Err(error) => return Err(error)
    }
  }
  Ok({
    source,
    rules: header_rules.copy(),
    max_cache_bytes,
    max_asset_bytes,
    probe_cache: @ref.Ref([]),
  })
}

///|
fn check_header_rule(
  rule : StaticHeaderRule,
) -> Result[Unit, @validation.DeclarationError] {
  let location = "static header rule \{rule.pattern}"
  if !rule.pattern.has_prefix("/") ||
    rule.pattern.any(fn(c) { c.is_control() || c == ' ' }) {
    return Err(
      decl_error(
        "invalid_static_rule",
        location,
        "the pattern is not an absolute path or splat pattern",
        "declare a pattern like /assets/* or /robots.txt",
      ),
    )
  }
  let splat = rule.pattern.has_suffix("/*")
  if rule.pattern.contains("*") && !splat {
    return Err(
      decl_error(
        "invalid_static_rule",
        location,
        "a splat is only allowed as the final /*",
        "declare the pattern as a path prefix plus /*",
      ),
    )
  }
  for (name, value) in rule.headers {
    let lowered = name.to_lower()
    if !valid_attr_name(lowered) {
      return Err(
        decl_error(
          "invalid_static_rule",
          location,
          "header \{name} is not a valid header name",
          "declare rules with valid header names",
        ),
      )
    }
    if lowered == "content-length" || lowered == "content-type" {
      return Err(
        decl_error(
          "invalid_static_rule",
          location,
          "header \{lowered} is owned by the resolver and cannot be ruled",
          "remove \{lowered} from the rule",
        ),
      )
    }
    if value.contains(":splat") && !splat {
      return Err(
        decl_error(
          "invalid_static_rule",
          location,
          "the :splat placeholder needs a splat pattern",
          "add /* to the pattern or remove the placeholder",
        ),
      )
    }
    if value.any(fn(c) { c.is_control() }) {
      return Err(
        decl_error(
          "invalid_static_rule",
          location,
          "header \{lowered} value contains a control character",
          "remove control characters from rule values",
        ),
      )
    }
  }
  for name in rule.withdraw {
    if !valid_attr_name(name) {
      return Err(
        decl_error(
          "invalid_static_rule",
          location,
          "withdrawn header \{name} is not a valid header name",
          "withdraw headers by valid name",
        ),
      )
    }
  }
  Ok(())
}

///|
fn mime_for_path(path : String) -> String {
  let lowered = path.to_lower()
  let extension = match lowered.rev_find(".") {
    Some(at) => lowered[at + 1:].to_owned()
    None => ""
  }
  match extension {
    "html" | "htm" => "text/html; charset=utf-8"
    "css" => "text/css; charset=utf-8"
    "js" | "mjs" => "text/javascript; charset=utf-8"
    "json" => "application/json"
    "txt" => "text/plain; charset=utf-8"
    "svg" => "image/svg+xml"
    "png" => "image/png"
    "jpg" | "jpeg" => "image/jpeg"
    "gif" => "image/gif"
    "webp" => "image/webp"
    "avif" => "image/avif"
    "ico" => "image/x-icon"
    "woff2" => "font/woff2"
    "woff" => "font/woff"
    "pdf" => "application/pdf"
    "xml" => "application/xml"
    "wasm" => "application/wasm"
    "map" => "application/json"
    _ => "application/octet-stream"
  }
}

///|
/// Normalizes a supplied content-type: essence lowercased, one
/// optional charset parameter kept. Anything else is invalid.
fn normalize_content_type(text : String) -> String? {
  let parts = split_char(text, ';')
  let essence = trim_ws(parts[0]).to_lower()
  let essence_parts = split_char(essence, '/')
  if essence_parts.length() != 2 {
    return None
  }
  for part in essence_parts {
    if part.is_empty() ||
      !part.all(fn(c) {
        (c.is_ascii_alphabetic() || c.is_ascii_digit()) ||
        c == '-' ||
        c == '.' ||
        c == '+' ||
        c == '_'
      }) {
      return None
    }
  }
  if parts.length() == 1 {
    return Some(essence)
  }
  if parts.length() == 2 {
    let parameter = trim_ws(parts[1]).to_lower()
    if parameter.has_prefix("charset=") {
      return Some(essence + "; " + parameter)
    }
  }
  None
}

///|
fn hashed_asset_name(path : String) -> Bool {
  // name.<8+ hex>.ext carries a content hash and may be immutable.
  let segments = split_char(path, '/')
  let file = segments[segments.length() - 1]
  let parts = split_char(file, '.')
  if parts.length() < 3 {
    return false
  }
  let hash = parts[parts.length() - 2]
  hash.length() >= 8 &&
  hash.all(fn(c) { c.is_ascii_hexdigit() })
}
