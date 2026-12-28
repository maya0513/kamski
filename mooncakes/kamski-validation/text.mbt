/// Text rules for email, date, coerce, and pattern schemas.
/// Lengths are Unicode scalar counts, never UTF-16 code units
/// (SPEC V-08, V-10).

///|
/// Number of Unicode scalar values in `text`.
pub fn scalar_length(text : String) -> Int32 {
  text.char_length()
}

///|
fn chars_of(text : String) -> Array[Char] {
  text.to_array()
}

///|
fn is_ascii_ws(c : Char) -> Bool {
  c == ' ' || c == '\t' || c == '\n' || c == '\r'
}

///|
fn trim_ascii(text : String) -> String {
  let chars = chars_of(text)
  let mut start = 0
  let mut end = chars.length()
  while start < end && is_ascii_ws(chars[start]) {
    start += 1
  }
  while end > start && is_ascii_ws(chars[end - 1]) {
    end -= 1
  }
  String::from_array(chars[start:end])
}

///|
fn split_char(text : String, sep : Char) -> Array[String] {
  let parts : Array[String] = []
  let mut current : Array[Char] = []
  for c in chars_of(text) {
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
fn is_letter(c : Char) -> Bool {
  // ASCII letters, plus any non-ASCII scalar that is not a digit,
  // whitespace, or control: internationalized local_part parts and domains
  // are allowed (V-08), so letters are not restricted to ASCII.
  c.is_ascii_alphabetic() ||
  (!c.is_ascii() && !c.is_whitespace() && !c.is_control() && !c.is_numeric())
}

///|
fn email_local_ok(local_part : String) -> Bool {
  let chars = chars_of(local_part)
  if chars.is_empty() || chars.length() > 64 {
    return false
  }
  if chars[0] == '.' || chars[chars.length() - 1] == '.' {
    return false
  }
  let specials = ".!#$%&'*+-/=?^_`{|}~"
  let mut prev_dot = false
  for c in chars {
    if c == '.' && prev_dot {
      return false
    }
    prev_dot = c == '.'
    let ok = is_letter(c) || c.is_ascii_digit() || specials.contains_char(c)
    if !ok {
      return false
    }
  }
  true
}

///|
fn email_domain_ok(domain : String) -> Bool {
  let labels = split_char(domain, '.')
  if labels.length() < 2 {
    return false
  }
  for i, label in labels {
    let chars = chars_of(label)
    if chars.is_empty() || chars.length() > 63 {
      return false
    }
    if chars[0] == '-' || chars[chars.length() - 1] == '-' {
      return false
    }
    let last = i == labels.length() - 1
    if last && chars.length() < 2 {
      return false
    }
    for c in chars {
      if last {
        if !is_letter(c) {
          return false
        }
      } else if !(is_letter(c) || c.is_ascii_digit() || c == '-') {
        return false
      }
    }
  }
  true
}

///|
/// Email validation only; the value is never normalized (SPEC V-08).
/// Quoted local_part parts and IP-literal domains are rejected.
pub fn is_valid_email(text : String) -> Bool {
  if scalar_length(text) > 254 {
    return false
  }
  let parts = split_char(text, '@')
  if parts.length() != 2 {
    return false
  }
  email_local_ok(parts[0]) && email_domain_ok(parts[1])
}

///|
fn digits_value(chars : Array[Char], start : Int32, count : Int32) -> Int32? {
  let mut value = 0
  for i in start..<(start + count) {
    let c = chars[i]
    if !c.is_ascii_digit() {
      return None
    }
    value = value * 10 + (c.to_int() - '0'.to_int())
  }
  Some(value)
}

///|
/// Calendar-date validation for `YYYY-MM-DD` (SPEC V-09). Year 0000
/// is rejected; the value stays a string.
pub fn is_valid_date(text : String) -> Bool {
  let chars = chars_of(text)
  if chars.length() != 10 || chars[4] != '-' || chars[7] != '-' {
    return false
  }
  guard digits_value(chars, 0, 4) is Some(year) else { return false }
  guard digits_value(chars, 5, 2) is Some(month) else { return false }
  guard digits_value(chars, 8, 2) is Some(day) else { return false }
  if year < 1 || month < 1 || month > 12 || day < 1 {
    return false
  }
  let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
  let days = match month {
    2 => if leap { 29 } else { 28 }
    4 | 6 | 9 | 11 => 30
    _ => 31
  }
  day <= days
}

///|
fn coerce_number_text_ok(text : String) -> Bool {
  // Strict decimal grammar: [+-]? (digits [. digits?] | . digits)
  // ([eE] [+-]? digits)?  -- hex, underscores, Infinity, NaN rejected.
  let chars = chars_of(text)
  let n = chars.length()
  let mut i = 0
  if i < n && (chars[i] == '+' || chars[i] == '-') {
    i += 1
  }
  let mut int_digits = 0
  while i < n && chars[i].is_ascii_digit() {
    i += 1
    int_digits += 1
  }
  let mut frac_digits = 0
  if i < n && chars[i] == '.' {
    i += 1
    while i < n && chars[i].is_ascii_digit() {
      i += 1
      frac_digits += 1
    }
  }
  if int_digits == 0 && frac_digits == 0 {
    return false
  }
  if i < n && (chars[i] == 'e' || chars[i] == 'E') {
    i += 1
    if i < n && (chars[i] == '+' || chars[i] == '-') {
      i += 1
    }
    let mut exp_digits = 0
    while i < n && chars[i].is_ascii_digit() {
      i += 1
      exp_digits += 1
    }
    if exp_digits == 0 {
      return false
    }
  }
  i == n
}

///|
extern "js" fn js_number(text : String) -> Double =
  #| (t) => Number(t)

///|
/// Parses a coerce-number string (SPEC V-11): surrounding whitespace
/// is allowed, everything else must be strict decimal. A magnitude
/// that overflows to infinity is rejected rather than fabricated.
fn parse_coerce_number(text : String) -> Double? {
  let trimmed = trim_ascii(text)
  if !coerce_number_text_ok(trimmed) {
    return None
  }
  let value = js_number(trimmed)
  if value == value && value != 1.0 / 0.0 && value != -1.0 / 0.0 {
    Some(value)
  } else {
    None
  }
}

///|
/// Parses a coerce-boolean string (SPEC V-11).
fn parse_coerce_boolean(text : String) -> Bool? {
  match trim_ascii(text) {
    "true" | "on" => Some(true)
    "false" | "off" => Some(false)
    _ => None
  }
}

///|
extern "js" fn js_regexp_valid(pattern : String) -> Bool =
  #| (p) => { try { new RegExp(p); return true; } catch { return false; } }

///|
extern "js" fn js_regexp_test(pattern : String, value : String) -> Bool =
  #| (p, v) => new RegExp(p).test(v)

///|
/// Pattern dialect is JavaScript RegExp, unanchored search, with no
/// match state carried between validations (SPEC V-06). A fresh
/// RegExp is built per call, so `lastIndex` can never leak.
fn pattern_valid(pattern : String) -> Bool {
  js_regexp_valid(pattern)
}

///|
fn pattern_matches(pattern : String, value : String) -> Bool {
  js_regexp_test(pattern, value)
}
