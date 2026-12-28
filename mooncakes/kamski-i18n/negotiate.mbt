///|
/// Accept-Language negotiation (SPEC I-05). Invalid entries are
/// skipped, q=0 excludes exactly that tag, and lookup follows
/// RFC 4647 with one extension: an ancestor range matches a declared
/// descendant locale. When nothing matches, the default locale is
/// returned even if it was excluded, because something must render;
/// that fallback is stated here rather than hidden.
pub(all) struct LanguageRange {
  tag : String
  quality : Double
}

///|
/// Parses an Accept-Language header value. Entries with a bad tag or
/// an out-of-range q are skipped; the rest keep header order.
pub fn parse_accept_language(header : String) -> Array[LanguageRange] {
  let ranges : Array[LanguageRange] = []
  for raw_entry in split_char(header, ',') {
    let entry = trim_ws(raw_entry)
    if entry.is_empty() {
      continue
    }
    let segments = split_char(entry, ';')
    let tag_text = trim_ws(segments[0])
    let mut quality = 1.0
    let mut valid = true
    for parameter in segments[1:] {
      let parameter = trim_ws(parameter)
      if parameter.has_prefix("q=") {
        match parse_decimal(trim_ws(parameter[2:].to_owned())) {
          Some(value) if value >= 0.0 && value <= 1.0 => quality = value
          _ => valid = false
        }
      } else if parameter.is_empty() {
        valid = false
      }
      // Unknown parameters are ignored; only q carries meaning here.
    }
    if !valid {
      continue
    }
    if tag_text == "*" {
      ranges.push({ tag: "*", quality, })
      continue
    }
    match Locale::parse(tag_text) {
      Ok(locale) => ranges.push({ tag: locale.to_string(), quality, })
      Err(_) => ()
    }
  }
  ranges
}

///|
/// Negotiates the catalog locale for an Accept-Language header.
/// A missing header negotiates to the default locale.
pub fn Catalog::negotiate(
  self : Catalog,
  header : String?,
) -> Locale {
  let ranges = match header {
    Some(text) => parse_accept_language(text)
    None => []
  }
  let excluded : Array[String] = []
  for range in ranges {
    if range.quality == 0.0 && range.tag != "*" {
      excluded.push(range.tag)
    }
  }
  let declared = self.locales()
  let acceptable = fn(locale : Locale) -> Bool {
    !excluded.contains(locale.to_string())
  }
  // q descending, header order breaking ties (stable insertion sort;
  // headers are short).
  let ordered : Array[LanguageRange] = []
  for range in ranges {
    if range.quality == 0.0 {
      continue
    }
    let mut index = ordered.length()
    while index > 0 && ordered[index - 1].quality < range.quality {
      index -= 1
    }
    ordered.insert(index, range)
  }
  for range in ordered {
    if range.tag == "*" {
      if acceptable(self.default_locale) {
        return self.default_locale
      }
      match find_in(declared, acceptable) {
        Some(locale) => return locale
        None => continue
      }
    }
    let wanted = Locale::parse(range.tag).unwrap()
    // At each truncation level, an exact declared locale wins, then
    // a declared descendant of that level, before truncating further.
    for level in wanted.fallback_chain() {
      match
        find_in(declared, fn(locale) {
          locale.to_string() == level.to_string() && acceptable(locale)
        }) {
        Some(locale) => return locale
        None => ()
      }
      match
        find_in(declared, fn(locale) {
          locale.has_ancestor(level) && acceptable(locale)
        }) {
        Some(locale) => return locale
        None => ()
      }
    }
  }
  self.default_locale
}
