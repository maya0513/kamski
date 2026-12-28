/// Backend endpoint declarations and dispatch (SPEC B). Declarations
/// are values checked at construction; dispatch is one async function
/// whose stage order is fixed by B-46. Nothing here guesses a
/// transport, a site origin, or a client IP: each is declared.

///|
fn decl_error(
  kind : String,
  location : String,
  cause : String,
  fix : String,
) -> @validation.DeclarationError {
  @validation.DeclarationError::new(kind~, location~, cause~, fix~)
}

///|
fn split_char(text : String, sep : Char) -> Array[String] {
  let parts : Array[String] = []
  let mut start = 0
  let chars = text.to_array()
  for i, c in chars {
    if c == sep {
      parts.push(text[start:i].to_owned())
      start = i + 1
    }
  }
  parts.push(text[start:].to_owned())
  parts
}

///|
fn trim(text : String) -> String {
  let chars = text.to_array()
  let mut start = 0
  let mut end = chars.length()
  while start < end &&
        (
          chars[start] == ' ' ||
          chars[start] == '\t' ||
          chars[start] == '\r' ||
          chars[start] == '\n'
        ) {
    start += 1
  }
  while end > start &&
        (
          chars[end - 1] == ' ' ||
          chars[end - 1] == '\t' ||
          chars[end - 1] == '\r' ||
          chars[end - 1] == '\n'
        ) {
    end -= 1
  }
  text[start:end].to_owned()
}

///|
fn is_token_char(c : Char) -> Bool {
  (c.is_ascii_alphabetic() || c.is_ascii_digit()) ||
  "!#$%&'*+-.^_`|~".contains(c.to_string())
}

///|
/// RFC 9110 token, the shape of header and cookie names.
fn is_token(text : String) -> Bool {
  !text.is_empty() && text.all(is_token_char)
}

///|
fn parse_int64(text : String) -> Int64? {
  if text.is_empty() {
    return None
  }
  let chars = text.to_array()
  let mut index = 0
  let mut negative = false
  if chars[0] == '-' {
    negative = true
    index = 1
  }
  if index >= chars.length() {
    return None
  }
  let mut value : Int64 = 0L
  while index < chars.length() {
    let c = chars[index]
    if !c.is_ascii_digit() {
      return None
    }
    value = value * 10L + (c.to_int() - '0'.to_int()).to_int64()
    index += 1
  }
  Some(if negative { -value } else { value })
}

///|
fn has_control(text : String) -> Bool {
  text.any(fn(c) { c.to_int() < 0x20 || c.to_int() == 0x7f })
}

///|
/// Canonical JSON text with sorted object keys, for fingerprints.
/// Two validated inputs that differ only in key order fingerprint
/// the same; different inputs do not collide through ordering.
pub fn canonical_json(value : @json.Json) -> String {
  match value {
    @json.Json::Object(fields) => {
      let keys : Array[String] = []
      for key, _ in fields {
        keys.push(key)
      }
      keys.sort()
      let parts = keys.map(fn(key) {
        @json.Json::string(key).stringify() + ":" + canonical_json(fields[key])
      })
      "{" + parts.join(",") + "}"
    }
    @json.Json::Array(items) => "[" + items.map(canonical_json).join(",") + "]"
    other => other.stringify()
  }
}

///|
fn json_string(value : @json.Json?) -> String? {
  match value {
    Some(@json.Json::String(text)) => Some(text)
    _ => None
  }
}

///|
fn json_number(value : @json.Json?) -> Double? {
  match value {
    Some(@json.Json::Number(n, ..)) => Some(n)
    _ => None
  }
}

///|
/// Internal control flow for declaration checking: checks raise,
/// public constructors catch and return the one DeclarationError
/// type (V-10). This keeps a long check list readable without
/// turning every step into a match.
pub suberror DeclarationRaised {
  DeclarationRaised(@validation.DeclarationError)
}

///|
fn[T] fail_decl(
  kind : String,
  location : String,
  cause : String,
  fix : String,
) -> T raise DeclarationRaised {
  raise DeclarationRaised(decl_error(kind, location, cause, fix))
}

///|
fn[T] must_decl(
  result : Result[T, @validation.DeclarationError],
) -> T raise DeclarationRaised {
  match result {
    Ok(value) => value
    Err(error) => raise DeclarationRaised(error)
  }
}

///|
fn[T] run_decl(
  body : () -> T raise DeclarationRaised,
) -> Result[T, @validation.DeclarationError] {
  Ok(body()) catch {
    DeclarationRaised(error) => Err(error)
  }
}

///|
fn[T] find_in(items : Array[T], predicate : (T) -> Bool) -> T? {
  for item in items {
    if predicate(item) {
      return Some(item)
    }
  }
  None
}
