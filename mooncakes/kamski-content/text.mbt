///|
/// Small text helpers shared inside content.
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
fn split_lines(text : String) -> Array[String] {
  let normalized = text.replace(old="\r\n", new="\n")
  split_char(normalized, '\n')
}

///|
fn is_space(c : Char) -> Bool {
  c == ' ' || c == '\t' || c == '\n' || c == '\r'
}

///|
fn trim_ws(text : String) -> String {
  let chars = text.to_array()
  let mut start = 0
  let mut end = chars.length()
  while start < end && is_space(chars[start]) {
    start += 1
  }
  while end > start && is_space(chars[end - 1]) {
    end -= 1
  }
  String::from_array(chars[start:end])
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
/// HTML/XML text escaping. Attribute values additionally escape the
/// double quote.
fn escape_text(text : String) -> String {
  let out : Array[String] = []
  for c in text.to_array() {
    match c {
      '&' => out.push("&amp;")
      '<' => out.push("&lt;")
      '>' => out.push("&gt;")
      _ => out.push(c.to_string())
    }
  }
  out.join("")
}

///|
fn escape_attr(text : String) -> String {
  let out : Array[String] = []
  for c in text.to_array() {
    match c {
      '&' => out.push("&amp;")
      '<' => out.push("&lt;")
      '>' => out.push("&gt;")
      '"' => out.push("&quot;")
      _ => out.push(c.to_string())
    }
  }
  out.join("")
}

///|
/// A slug id: lowercase alphanumeric words joined by single hyphens
/// or underscores. Ids become URL segments and manifest keys, so the
/// shape is fixed at declaration time (CT-02).
fn is_slug(text : String) -> Bool {
  let chars = text.to_array()
  if chars.is_empty() {
    return false
  }
  let mut previous_separator = true
  for c in chars {
    if c.is_ascii_lowercase() || c.is_ascii_digit() {
      previous_separator = false
    } else if c == '-' || c == '_' {
      if previous_separator {
        return false
      }
      previous_separator = true
    } else {
      return false
    }
  }
  !previous_separator
}

///|
fn json_string(value : @json.Json?) -> String? {
  match value {
    Some(@json.Json::String(text)) => Some(text)
    _ => None
  }
}

///|
fn count_occurrences(haystack : String, needle : String) -> Int32 {
  if needle.is_empty() {
    return 0
  }
  let mut count = 0
  let mut rest = haystack
  while true {
    match rest.find(needle) {
      Some(at) => {
        count += 1
        rest = rest[at + needle.length():].to_owned()
      }
      None => break
    }
  }
  count
}
