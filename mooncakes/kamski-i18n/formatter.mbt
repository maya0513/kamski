///|
/// The formatter seam (SPEC I-04). Number, date/time, and plural
/// rules for en and ja are built in. Any other locale must be covered
/// by a declared custom formatter or catalog construction fails:
/// formatting a locale with another locale's rules would produce a
/// plausible wrong answer, so it is never done silently. Built-in
/// date/time rendering is UTC; a custom formatter owns its timezone
/// choice.
#derive(Eq, Debug)
pub(all) enum NumberStyle {
  DecimalStyle
  IntegerStyle
  PercentStyle
}

///|
#derive(Eq, Debug)
pub(all) enum DateStyle {
  ShortStyle
  MediumStyle
  LongStyle
  FullStyle
}

///|
/// A declared formatter covering the named locales (exact tags or
/// bare languages). The functions return Err with a reason instead of
/// guessing when a value is outside what they can render.
pub(all) struct Formatter {
  locales : Array[String]
  number : (Locale, Double, NumberStyle) -> Result[String, String]
  date : (Locale, Int64, DateStyle) -> Result[String, String]
  time : (Locale, Int64, DateStyle) -> Result[String, String]
  plural_category : (Locale, Double, Bool) -> String
}

///|
pub fn formatter(
  locales~ : Array[String],
  number~ : (Locale, Double, NumberStyle) -> Result[String, String],
  date~ : (Locale, Int64, DateStyle) -> Result[String, String],
  time~ : (Locale, Int64, DateStyle) -> Result[String, String],
  plural_category~ : (Locale, Double, Bool) -> String,
) -> Result[Formatter, @validation.DeclarationError] {
  if locales.is_empty() {
    return Err(
      decl_error(
        "invalid_formatter",
        "formatter",
        "the formatter declares no locales it covers",
        "name the locales this formatter can render",
      ),
    )
  }
  let canonical : Array[String] = []
  for tag in locales {
    match Locale::parse(tag) {
      Ok(locale) => {
        let name = locale.to_string()
        if canonical.contains(name) {
          return Err(
            decl_error(
              "invalid_formatter",
              "formatter",
              "locale \{name} is declared twice",
              "declare each covered locale once",
            ),
          )
        }
        canonical.push(name)
      }
      Err(error) => return Err(error)
    }
  }
  Ok({ locales: canonical, number, date, time, plural_category, })
}

///|
fn formatter_covers(formatter : Formatter, locale : Locale) -> Bool {
  formatter.locales.contains(locale.to_string()) ||
  formatter.locales.contains(locale.language)
}

///|
fn builtin_covers(locale : Locale) -> Bool {
  locale.language == "en" || locale.language == "ja"
}

///|
/// The formatter that will render `locale`: a declared custom
/// formatter wins, then the en/ja built-ins. None means the locale
/// cannot be formatted and construction must fail (I-04).
fn resolve_formatter(
  formatters : Array[Formatter],
  locale : Locale,
) -> Formatter? {
  match find_in(formatters, fn(f) { formatter_covers(f, locale) }) {
    Some(custom) => Some(custom)
    None =>
      if builtin_covers(locale) {
        Some(builtin_formatter())
      } else {
        None
      }
  }
}

///|
fn builtin_formatter() -> Formatter {
  {
    locales: ["en", "ja"],
    number: fn(locale, value, style) { Ok(format_number_builtin(locale, value, style)) },
    date: fn(locale, ms, style) { Ok(format_date_builtin(locale, ms, style)) },
    time: fn(locale, ms, style) { Ok(format_time_builtin(locale, ms, style)) },
    plural_category: fn(locale, value, ordinal) {
      plural_category_builtin(locale, value, ordinal)
    },
  }
}

///|
fn round_half_away(value : Double) -> Double {
  if value >= 0.0 {
    (value + 0.5).floor()
  } else {
    (value - 0.5).ceil()
  }
}

///|
fn group_digits(digits : String) -> String {
  let chars = digits.to_array()
  let parts : Array[String] = []
  let mut index = chars.length()
  while index > 0 {
    let start = if index - 3 > 0 { index - 3 } else { 0 }
    parts.push(String::from_array(chars[start:index]))
    index = start
  }
  let ordered : Array[String] = []
  let mut i = parts.length() - 1
  while i >= 0 {
    ordered.push(parts[i])
    i -= 1
  }
  ordered.join(",")
}

///|
fn render_decimal(value : Double) -> String {
  // JS number rendering for the fraction, grouped integer part. The
  // values that reach here are finite; non-finite is refused by the
  // caller before formatting.
  let sign = if value < 0.0 { "-" } else { "" }
  let magnitude = value.abs()
  let integer = magnitude.floor()
  let integer_text = group_digits("\{integer.to_int64()}")
  let fraction = magnitude - integer
  if fraction == 0.0 {
    sign + integer_text
  } else {
    let rendered = "\{magnitude}"
    match rendered.find(".") {
      Some(dot) => sign + integer_text + rendered[dot:].to_owned()
      None => sign + integer_text
    }
  }
}

///|
fn format_number_builtin(
  locale : Locale,
  value : Double,
  style : NumberStyle,
) -> String {
  let _ = locale
  match style {
    DecimalStyle => render_decimal(value)
    IntegerStyle => render_decimal(round_half_away(value))
    PercentStyle => render_decimal(round_half_away(value * 100.0)) + "%"
  }
}

///|
fn plural_category_builtin(
  locale : Locale,
  value : Double,
  ordinal : Bool,
) -> String {
  if locale.language == "ja" {
    return "other"
  }
  // English. Cardinal: one for exactly 1. Ordinal: one/two/few by
  // the final digit, with the 11/12/13 exceptions.
  if !ordinal {
    return if value == 1.0 { "one" } else { "other" }
  }
  if value != value.floor() || value < 0.0 {
    return "other"
  }
  let n = value.to_int64()
  let mod100 = n % 100L
  if mod100 >= 11L && mod100 <= 13L {
    return "other"
  }
  match n % 10L {
    1L => "one"
    2L => "two"
    3L => "few"
    _ => "other"
  }
}

///|
/// Civil date and time in UTC from epoch milliseconds.
priv struct Civil {
  year : Int64
  month : Int64
  day : Int64
  hour : Int64
  minute : Int64
  second : Int64
  weekday : Int64
}

///|
fn civil_from_ms(ms : Int64) -> Civil {
  let days = if ms >= 0L { ms / 86400000L } else { (ms - 86399999L) / 86400000L }
  let day_ms = ms - days * 86400000L
  // Howard Hinnant's civil-from-days algorithm.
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
  let weekday = ((days % 7L) + 11L) % 7L
  {
    year,
    month,
    day,
    hour: day_ms / 3600000L,
    minute: (day_ms % 3600000L) / 60000L,
    second: (day_ms % 60000L) / 1000L,
    weekday,
  }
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
fn format_date_builtin(locale : Locale, ms : Int64, style : DateStyle) -> String {
  let civil = civil_from_ms(ms)
  if locale.language == "ja" {
    match style {
      ShortStyle => "\{civil.year}/\{pad2(civil.month)}/\{pad2(civil.day)}"
      MediumStyle | LongStyle =>
        "\{civil.year}年\{civil.month}月\{civil.day}日"
      FullStyle => {
        let weekdays = ["日", "月", "火", "水", "木", "金", "土"]
        "\{civil.year}年\{civil.month}月\{civil.day}日\{weekdays[civil.weekday.to_int()]}曜日"
      }
    }
  } else {
    let months = [
      "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct",
      "Nov", "Dec",
    ]
    let months_long = [
      "January", "February", "March", "April", "May", "June", "July",
      "August", "September", "October", "November", "December",
    ]
    let weekdays = [
      "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday",
      "Saturday",
    ]
    let month_index = (civil.month - 1L).to_int()
    match style {
      ShortStyle => "\{civil.month}/\{civil.day}/\{civil.year}"
      MediumStyle =>
        "\{months[month_index]} \{civil.day}, \{civil.year}"
      LongStyle =>
        "\{months_long[month_index]} \{civil.day}, \{civil.year}"
      FullStyle =>
        "\{weekdays[civil.weekday.to_int()]}, \{months_long[month_index]} \{civil.day}, \{civil.year}"
    }
  }
}

///|
fn format_time_builtin(locale : Locale, ms : Int64, style : DateStyle) -> String {
  let civil = civil_from_ms(ms)
  if locale.language == "ja" {
    match style {
      ShortStyle => "\{civil.hour}:\{pad2(civil.minute)}"
      _ => "\{civil.hour}:\{pad2(civil.minute)}:\{pad2(civil.second)}"
    }
  } else {
    let suffix = if civil.hour < 12L { "AM" } else { "PM" }
    let hour12 = match civil.hour % 12L {
      0L => 12L
      other => other
    }
    match style {
      ShortStyle => "\{hour12}:\{pad2(civil.minute)} \{suffix}"
      _ => "\{hour12}:\{pad2(civil.minute)}:\{pad2(civil.second)} \{suffix}"
    }
  }
}
