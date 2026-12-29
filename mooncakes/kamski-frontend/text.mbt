///|
/// Small text helpers shared inside frontend.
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
fn json_string(value : @json.Json?) -> String? {
  match value {
    Some(@json.Json::String(text)) => Some(text)
    _ => None
  }
}

///|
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
/// Percent-encodes one path segment: everything outside the
/// unreserved set becomes %XX of its UTF-8 bytes.
fn percent_encode_segment(text : String) -> String {
  let hex = "0123456789ABCDEF".to_array()
  let out : Array[String] = []
  for byte in @utf8.encode(text) {
    let value = byte.to_int()
    let c = value.unsafe_to_char()
    if c.is_ascii_alphabetic() ||
      c.is_ascii_digit() ||
      c == '-' ||
      c == '_' ||
      c == '.' ||
      c == '~' {
      out.push(c.to_string())
    } else {
      out.push("%" + hex[value / 16].to_string() + hex[value % 16].to_string())
    }
  }
  out.join("")
}

///|
fn percent_decode_segment(segment : String) -> String {
  let chars = segment.to_array()
  let bytes : Array[Byte] = []
  let mut i = 0
  while i < chars.length() {
    if chars[i] == '%' && i + 2 < chars.length() {
      let hi = hex_value(chars[i + 1])
      let lo = hex_value(chars[i + 2])
      match (hi, lo) {
        (Some(hi), Some(lo)) => {
          bytes.push((hi * 16 + lo).to_byte())
          i += 3
          continue
        }
        _ => ()
      }
    }
    for byte in @utf8.encode(chars[i].to_string()) {
      bytes.push(byte)
    }
    i += 1
  }
  @utf8.decode(Bytes::from_array(bytes[:])[:]) catch {
    _ => segment
  }
}

///|
fn hex_value(c : Char) -> Int32? {
  if c.is_ascii_digit() {
    Some(c.to_int() - '0'.to_int())
  } else if 'a' <= c && c <= 'f' {
    Some(c.to_int() - 'a'.to_int() + 10)
  } else if 'A' <= c && c <= 'F' {
    Some(c.to_int() - 'A'.to_int() + 10)
  } else {
    None
  }
}

///|
fn[T] Array::first_or_none(self : Array[T]) -> T? {
  if self.is_empty() {
    None
  } else {
    Some(self[0])
  }
}
