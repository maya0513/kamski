///|
/// Feeds (SPEC CT-08). RSS 2.0 and Atom rendering live in the core;
/// writing files is the embedding layer's. Date input is RFC 3339,
/// RSS output converts to RFC 822 GMT, and every link must be an
/// absolute http(s) URL: an origin is never guessed from a request.
pub(all) struct FeedDecl {
  title : String
  link : String
  description : String?
  language : String?
  updated : String?
}

///|
pub(all) struct FeedItem {
  title : String
  link : String
  id : String?
  summary : String?
  content : String?
  published : String?
  updated : String?
  author : String?
}

///|
fn absolute_http_url(text : String) -> Bool {
  let lowered = text.to_lower()
  if !lowered.has_prefix("https://") && !lowered.has_prefix("http://") {
    return false
  }
  if text.any(fn(c) { c.is_control() || c == ' ' }) {
    return false
  }
  // The origin part must itself be a valid serialized origin.
  let rest = text[lowered.find("://").unwrap() + 3:].to_owned()
  let origin = match rest.find("/") {
    Some(at) => text[0:text.length() - rest.length() + at].to_owned()
    None => text
  }
  match @core.SiteOrigin::parse(origin) {
    Ok(_) => true
    Err(_) => false
  }
}

///|
fn feed_error(cause : String) -> @validation.DeclarationError {
  decl_error(
    "invalid_feed", "feed", cause, "declare the feed with a title and an absolute http(s) link",
  )
}

///|
pub fn feed_decl(
  title~ : String,
  link~ : String,
  description~ : String? = None,
  language~ : String? = None,
  updated~ : String? = None,
) -> Result[FeedDecl, @validation.DeclarationError] {
  if trim_ws(title).is_empty() {
    return Err(feed_error("the feed title is empty"))
  }
  if !absolute_http_url(link) {
    return Err(feed_error("feed link \{link} is not an absolute http(s) URL"))
  }
  match language {
    Some(tag) =>
      match @i18n.Locale::parse(tag) {
        Ok(_) => ()
        Err(error) => return Err(error)
      }
    None => ()
  }
  match updated {
    Some(text) =>
      match parse_rfc3339_ms(text) {
        Some(_) => ()
        None => return Err(feed_error("feed updated \{text} is not RFC 3339"))
      }
    None => ()
  }
  Ok({ title, link, description, language, updated, })
}

///|
pub fn feed_item(
  title~ : String,
  link~ : String,
  id~ : String? = None,
  summary~ : String? = None,
  content~ : String? = None,
  published~ : String? = None,
  updated~ : String? = None,
  author~ : String? = None,
) -> FeedItem {
  { title, link, id, summary, content, published, updated, author, }
}

///|
fn check_items(
  items : Array[FeedItem],
) -> Result[Unit, @validation.DeclarationError] {
  for item in items {
    if trim_ws(item.title).is_empty() {
      return Err(feed_error("a feed item title is empty"))
    }
    if !absolute_http_url(item.link) {
      return Err(
        feed_error(
          "feed item link \{item.link} is not an absolute http(s) URL; relative links are refused",
        ),
      )
    }
    for date in [item.published, item.updated] {
      match date {
        Some(text) =>
          match parse_rfc3339_ms(text) {
            Some(_) => ()
            None =>
              return Err(feed_error("feed item date \{text} is not RFC 3339"))
          }
        None => ()
      }
    }
  }
  Ok(())
}

///|
fn parse_fixed(text : String, start : Int32, length : Int32) -> Int64? {
  let chars = text.to_array()
  if start + length > chars.length() {
    return None
  }
  let mut value = 0L
  let mut i = start
  while i < start + length {
    let c = chars[i]
    if !c.is_ascii_digit() {
      return None
    }
    value = value * 10L + (c.to_int() - '0'.to_int()).to_int64()
    i += 1
  }
  Some(value)
}

///|
fn days_from_civil(year : Int64, month : Int64, day : Int64) -> Int64 {
  let y = if month <= 2L { year - 1L } else { year }
  let era = if y >= 0L { y / 400L } else { (y - 399L) / 400L }
  let yoe = y - era * 400L
  let mp = if month > 2L { month - 3L } else { month + 9L }
  let doy = (153L * mp + 2L) / 5L + day - 1L
  let doe = yoe * 365L + yoe / 4L - yoe / 100L + doy
  era * 146097L + doe - 719468L
}

///|
/// RFC 3339 to epoch milliseconds. A zone is required.
fn parse_rfc3339_ms(text : String) -> Int64? {
  if text.length() < 20 {
    return None
  }
  let date_part = text[0:10].to_owned()
  if !@validation.is_valid_date(date_part) {
    return None
  }
  let chars = text.to_array()
  if chars[10] != 'T' && chars[10] != 't' {
    return None
  }
  guard parse_fixed(text, 0, 4) is Some(year) else { return None }
  guard parse_fixed(text, 5, 2) is Some(month) else { return None }
  guard parse_fixed(text, 8, 2) is Some(day) else { return None }
  guard parse_fixed(text, 11, 2) is Some(hour) else { return None }
  guard parse_fixed(text, 14, 2) is Some(minute) else { return None }
  guard parse_fixed(text, 17, 2) is Some(second) else { return None }
  if hour > 23L ||
    minute > 59L ||
    second > 60L ||
    chars[13] != ':' ||
    chars[16] != ':' {
    return None
  }
  let mut index = 19
  let mut millis = 0L
  if index < chars.length() && chars[index] == '.' {
    index += 1
    let mut digits = 0
    let mut fraction = 0L
    while index < chars.length() && chars[index].is_ascii_digit() {
      if digits < 3 {
        fraction = fraction * 10L +
          (chars[index].to_int() - '0'.to_int()).to_int64()
      }
      digits += 1
      index += 1
    }
    if digits == 0 {
      return None
    }
    while digits < 3 {
      fraction *= 10L
      digits += 1
    }
    millis = fraction
  }
  if index >= chars.length() {
    return None
  }
  let offset_ms = if (chars[index] == 'Z' || chars[index] == 'z') &&
    index == chars.length() - 1 {
    0L
  } else if (chars[index] == '+' || chars[index] == '-') &&
    index + 6 == chars.length() &&
    chars[index + 3] == ':' {
    guard parse_fixed(text, index + 1, 2) is Some(offset_hour) else {
      return None
    }
    guard parse_fixed(text, index + 4, 2) is Some(offset_minute) else {
      return None
    }
    if offset_hour > 14L || offset_minute > 59L {
      return None
    }
    let magnitude = (offset_hour * 60L + offset_minute) * 60000L
    if chars[index] == '+' {
      magnitude
    } else {
      -magnitude
    }
  } else {
    return None
  }
  Some(
    days_from_civil(year, month, day) * 86400000L +
    hour * 3600000L +
    minute * 60000L +
    second * 1000L +
    millis -
    offset_ms,
  )
}

///|
fn civil_from_ms(
  ms : Int64,
) -> (Int64, Int64, Int64, Int64, Int64, Int64, Int64) {
  let days = if ms >= 0L {
    ms / 86400000L
  } else {
    (ms - 86399999L) / 86400000L
  }
  let day_ms = ms - days * 86400000L
  let z = days + 719468L
  let era = if z >= 0L { z / 146097L } else { (z - 146096L) / 146097L }
  let doe = z - era * 146097L
  let yoe = (doe - doe / 1460L + doe / 36524L - doe / 146096L) / 365L
  let y = yoe + era * 400L
  let doy = doe - (365L * yoe + yoe / 4L - yoe / 100L)
  let mp = (5L * doy + 2L) / 153L
  let day = doy - (153L * mp + 2L) / 5L + 1L
  let month = if mp < 10L { mp + 3L } else { mp - 9L }
  let year = if month <= 2L { y + 1L } else { y }
  let weekday = (days % 7L + 11L) % 7L
  (
    year,
    month,
    day,
    day_ms / 3600000L,
    day_ms % 3600000L / 60000L,
    day_ms % 60000L / 1000L,
    weekday,
  )
}

///|
fn pad2(value : Int64) -> String {
  if value < 10L {
    "0\{value}"
  } else {
    "\{value}"
  }
}

///|
/// RFC 822 GMT, as RSS pubDate requires.
fn rfc822_gmt(ms : Int64) -> String {
  let (year, month, day, hour, minute, second, weekday) = civil_from_ms(ms)
  let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
  let months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov",
    "Dec",
  ]
  "\{weekdays[weekday.to_int()]}, \{pad2(day)} \{months[(month - 1L).to_int()]} \{year} \{pad2(hour)}:\{pad2(minute)}:\{pad2(second)} GMT"
}

///|
/// RFC 3339 in UTC, for Atom dates.
fn rfc3339_utc(ms : Int64) -> String {
  let (year, month, day, hour, minute, second, _) = civil_from_ms(ms)
  "\{year}-\{pad2(month)}-\{pad2(day)}T\{pad2(hour)}:\{pad2(minute)}:\{pad2(second)}Z"
}
