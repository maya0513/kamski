///|
/// Small text helpers shared inside i18n.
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
fn title_case(text : String) -> String {
  let lowered = text.to_lower().to_array()
  if lowered.is_empty() {
    return ""
  }
  let first = lowered[0].to_string().to_upper()
  first + String::from_array(lowered[1:])
}

///|
fn all_alpha(text : String) -> Bool {
  !text.is_empty() && text.all(fn(c) { c.is_ascii_alphabetic() })
}

///|
fn all_alnum(text : String) -> Bool {
  !text.is_empty() &&
  text.all(fn(c) { c.is_ascii_alphabetic() || c.is_ascii_digit() })
}

///|
fn parse_decimal(text : String) -> Double? {
  // Strict decimal: digits with an optional fraction, no sign, no
  // exponent. Used for Accept-Language q values, where anything else
  // makes the entry invalid rather than approximately right.
  let chars = text.to_array()
  if chars.is_empty() {
    return None
  }
  let mut value = 0.0
  let mut scale = 0.0
  let mut seen_dot = false
  let mut digits = 0
  for c in chars {
    if c == '.' {
      if seen_dot {
        return None
      }
      seen_dot = true
      scale = 0.1
    } else if c.is_ascii_digit() {
      digits += 1
      let digit = (c.to_int() - '0'.to_int()).to_double()
      if seen_dot {
        value += digit * scale
        scale /= 10.0
      } else {
        value = value * 10.0 + digit
      }
    } else {
      return None
    }
  }
  if digits == 0 {
    None
  } else {
    Some(value)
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
