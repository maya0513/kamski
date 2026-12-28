///|
/// Small helpers shared inside runtime.
fn decl_error(
  kind : String,
  location : String,
  cause : String,
  fix : String,
) -> @validation.DeclarationError {
  @validation.DeclarationError::new(kind~, location~, cause~, fix~)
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

///|
fn json_string(value : @json.Json?) -> String? {
  match value {
    Some(@json.Json::String(text)) => Some(text)
    _ => None
  }
}

///|
fn split_char(text : String, sep : Char) -> Array[String] {
  let parts : Array[String] = []
  let mut current : Array[Char] = []
  for c in text.to_array() {
    if c == sep {
      parts.push(String::from_array(current[:]))
      current = []
    } else {
      current.push(c)
    }
  }
  parts.push(String::from_array(current[:]))
  parts
}

///|
fn pattern_shape(source : String) -> String {
  split_char(source, '/')
    .map(fn(segment) {
      if segment.has_prefix("[...") {
        "[...]"
      } else if segment.has_prefix("[") {
        "[]"
      } else {
        segment
      }
    })
    .join("/")
}
