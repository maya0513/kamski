///|
/// Small text helpers shared inside core. Percent-decoding follows
/// SPEC C-01: a broken escape or invalid UTF-8 leaves the raw segment
/// untouched so downstream validation sees the original text, while a
/// decoded control character makes a route param not match at all.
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
/// Percent-decodes one segment. Returns the raw segment unchanged
/// when any escape is broken or the decoded bytes are not valid
/// UTF-8 (SPEC C-01). When `plus_as_space` is set, `+` decodes to a
/// space first (query strings, C-06); `%2B` still decodes to `+`.
fn percent_decode(segment : String, plus_as_space : Bool) -> String {
  let chars = segment.to_array()
  let bytes : Array[Byte] = []
  let mut i = 0
  while i < chars.length() {
    let c = chars[i]
    if c == '%' {
      if i + 2 >= chars.length() {
        return segment
      }
      match (hex_value(chars[i + 1]), hex_value(chars[i + 2])) {
        (Some(hi), Some(lo)) => bytes.push((hi * 16 + lo).to_byte())
        _ => return segment
      }
      i += 3
    } else if c == '+' && plus_as_space {
      bytes.push(' '.to_int().to_byte())
      i += 1
    } else {
      for byte in @utf8.encode(c.to_string()) {
        bytes.push(byte)
      }
      i += 1
    }
  }
  @utf8.decode(Bytes::from_array(bytes[:])[:]) catch {
    _ => segment
  }
}

///|
fn has_control_char(text : String) -> Bool {
  text.any(fn(c) { c.is_control() })
}

///|
fn decl_error(
  kind : String,
  location : String,
  cause : String,
  fix : String,
) -> @validation.DeclarationError {
  @validation.DeclarationError::new(kind~, location~, cause~, fix~)
}
