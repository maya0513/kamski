///|
/// Message rendering. Argument values are JSON values; a missing
/// argument or a value of the wrong kind is an error naming the
/// placeholder, never an empty string standing in for data.
fn render_error(
  location : String,
  cause : String,
  fix : String,
) -> @validation.DeclarationError {
  decl_error("message_render_failed", location, cause, fix)
}

///|
fn argument_value(
  args : Array[(String, @json.Json)],
  name : String,
  location : String,
) -> Result[@json.Json, @validation.DeclarationError] {
  match find_in(args, fn(entry) { entry.0 == name }) {
    Some(entry) => Ok(entry.1)
    None =>
      Err(
        render_error(
          location,
          "no value was supplied for placeholder \{name}",
          "pass \{name} in the argument list",
        ),
      )
  }
}

///|
fn number_argument(
  args : Array[(String, @json.Json)],
  name : String,
  location : String,
) -> Result[Double, @validation.DeclarationError] {
  match argument_value(args, name, location) {
    Err(error) => Err(error)
    Ok(@json.Json::Number(value, ..)) =>
      if value.is_finite() {
        Ok(value)
      } else {
        Err(
          render_error(
            location,
            "placeholder \{name} is not a finite number",
            "pass a finite number for \{name}",
          ),
        )
      }
    Ok(_) =>
      Err(
        render_error(
          location,
          "placeholder \{name} needs a number value",
          "pass a number for \{name}",
        ),
      )
  }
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
fn parse_fixed_int(text : String, start : Int32, length : Int32) -> Int64? {
  let chars = text.to_array()
  if start + length > chars.length() {
    return None
  }
  let mut value = 0L
  let mut i = start
  while i < start + length {
    let c = chars[i]
    i += 1
    if !c.is_ascii_digit() {
      return None
    }
    value = value * 10L + (c.to_int() - '0'.to_int()).to_int64()
  }
  Some(value)
}

///|
/// A date argument is epoch milliseconds, an ISO date, or an ISO
/// date-time with an explicit zone. A zone-less date-time is refused:
/// guessing the reader's timezone would invent the instant.
fn date_argument_ms(
  args : Array[(String, @json.Json)],
  name : String,
  location : String,
) -> Result[Int64, @validation.DeclarationError] {
  let invalid = render_error(
    location,
    "placeholder \{name} needs epoch milliseconds or an ISO date or zoned date-time",
    "pass milliseconds, YYYY-MM-DD, or YYYY-MM-DDTHH:MM:SSZ for \{name}",
  )
  match argument_value(args, name, location) {
    Err(error) => Err(error)
    Ok(@json.Json::Number(value, ..)) =>
      if value.is_finite() && value == value.floor() {
        Ok(value.to_int64())
      } else {
        Err(invalid)
      }
    Ok(@json.Json::String(text)) => {
      if text.length() == 10 {
        if !@validation.is_valid_date(text) {
          return Err(invalid)
        }
        let year = parse_fixed_int(text, 0, 4).unwrap()
        let month = parse_fixed_int(text, 5, 2).unwrap()
        let day = parse_fixed_int(text, 8, 2).unwrap()
        return Ok(days_from_civil(year, month, day) * 86400000L)
      }
      // YYYY-MM-DDTHH:MM[:SS[.fff]](Z|+-HH:MM)
      if text.length() < 17 || text.to_array()[10] != 'T' {
        return Err(invalid)
      }
      let date_part = text[0:10].to_owned()
      if !@validation.is_valid_date(date_part) {
        return Err(invalid)
      }
      let year = parse_fixed_int(text, 0, 4).unwrap()
      let month = parse_fixed_int(text, 5, 2).unwrap()
      let day = parse_fixed_int(text, 8, 2).unwrap()
      let hour = parse_fixed_int(text, 11, 2)
      let minute = parse_fixed_int(text, 14, 2)
      let (hour, minute) = match (hour, minute) {
        (Some(h), Some(m)) if h < 24L && m < 60L => (h, m)
        _ => return Err(invalid)
      }
      let mut index = 16
      let mut second = 0L
      let mut millis = 0L
      let chars = text.to_array()
      if index < chars.length() && chars[index] == ':' {
        match parse_fixed_int(text, index + 1, 2) {
          Some(s) if s < 60L => second = s
          _ => return Err(invalid)
        }
        index += 3
        if index < chars.length() && chars[index] == '.' {
          let mut digits = 0
          let mut fraction = 0L
          index += 1
          while index < chars.length() && chars[index].is_ascii_digit() {
            if digits < 3 {
              fraction = fraction * 10L +
                (chars[index].to_int() - '0'.to_int()).to_int64()
            }
            digits += 1
            index += 1
          }
          if digits == 0 {
            return Err(invalid)
          }
          while digits < 3 {
            fraction *= 10L
            digits += 1
          }
          millis = fraction
        }
      }
      if index >= chars.length() {
        return Err(invalid)
      }
      let offset_ms = if chars[index] == 'Z' && index == chars.length() - 1 {
        0L
      } else if (chars[index] == '+' || chars[index] == '-') &&
        index + 6 == chars.length() &&
        chars[index + 3] == ':' {
        match
          (
            parse_fixed_int(text, index + 1, 2),
            parse_fixed_int(text, index + 4, 2),
          ) {
          (Some(h), Some(m)) if h <= 14L && m < 60L => {
            let magnitude = (h * 60L + m) * 60000L
            if chars[index] == '+' {
              magnitude
            } else {
              -magnitude
            }
          }
          _ => return Err(invalid)
        }
      } else {
        return Err(invalid)
      }
      Ok(
        days_from_civil(year, month, day) * 86400000L +
        hour * 3600000L +
        minute * 60000L +
        second * 1000L +
        millis -
        offset_ms,
      )
    }
    Ok(_) => Err(invalid)
  }
}

///|
fn render_parts(
  parts : Array[MessagePart],
  args : Array[(String, @json.Json)],
  formatter : Formatter,
  locale : Locale,
  pound : Double?,
  location : String,
) -> Result[String, @validation.DeclarationError] {
  let out : Array[String] = []
  for part in parts {
    let rendered = match part {
      TextPart(text) => Ok(text)
      PoundPart =>
        match pound {
          Some(value) =>
            match (formatter.number)(locale, value, DecimalStyle) {
              Ok(text) => Ok(text)
              Err(reason) =>
                Err(
                  render_error(location, reason, "fix the declared formatter"),
                )
            }
          None => Ok("#")
        }
      ArgPart(name) =>
        match argument_value(args, name, location) {
          Err(error) => Err(error)
          Ok(@json.Json::String(text)) => Ok(text)
          Ok(@json.Json::True) => Ok("true")
          Ok(@json.Json::False) => Ok("false")
          Ok(@json.Json::Number(value, ..)) =>
            if value.is_finite() {
              match (formatter.number)(locale, value, DecimalStyle) {
                Ok(text) => Ok(text)
                Err(reason) =>
                  Err(
                    render_error(location, reason, "fix the declared formatter"),
                  )
              }
            } else {
              Err(
                render_error(
                  location,
                  "placeholder \{name} is not a finite number",
                  "pass a finite number for \{name}",
                ),
              )
            }
          Ok(_) =>
            Err(
              render_error(
                location,
                "placeholder \{name} needs a string, number, or boolean value",
                "pass a scalar value for \{name}",
              ),
            )
        }
      NumberPart(name, style) =>
        match number_argument(args, name, location) {
          Err(error) => Err(error)
          Ok(value) =>
            match (formatter.number)(locale, value, style) {
              Ok(text) => Ok(text)
              Err(reason) =>
                Err(
                  render_error(location, reason, "fix the declared formatter"),
                )
            }
        }
      DatePart(name, is_time, style) =>
        match date_argument_ms(args, name, location) {
          Err(error) => Err(error)
          Ok(ms) => {
            let render = if is_time { formatter.time } else { formatter.date }
            match render(locale, ms, style) {
              Ok(text) => Ok(text)
              Err(reason) =>
                Err(
                  render_error(location, reason, "fix the declared formatter"),
                )
            }
          }
        }
      PluralPart(name, offset, options, ordinal) =>
        match number_argument(args, name, location) {
          Err(error) => Err(error)
          Ok(value) => {
            // Exact selectors compare the original value; category
            // selection and # use the offset-adjusted value (ICU).
            let adjusted = value - offset
            let exact = find_in(options, fn(option) {
              match option.0 {
                ExactSelector(wanted) => wanted == value
                CategorySelector(_) => false
              }
            })
            let category = (formatter.plural_category)(
              locale, adjusted, ordinal,
            )
            let chosen = match exact {
              Some(option) => Some(option)
              None =>
                match
                  find_in(options, fn(option) {
                    match option.0 {
                      CategorySelector(wanted) => wanted == category
                      ExactSelector(_) => false
                    }
                  }) {
                  Some(option) => Some(option)
                  None =>
                    find_in(options, fn(option) {
                      match option.0 {
                        CategorySelector("other") => true
                        _ => false
                      }
                    })
                }
            }
            match chosen {
              Some((_, branch)) =>
                render_parts(
                  branch,
                  args,
                  formatter,
                  locale,
                  Some(adjusted),
                  location,
                )
              None =>
                Err(
                  render_error(
                    location,
                    "no plural branch matched \{name}",
                    "declare an other branch",
                  ),
                )
            }
          }
        }
      SelectPart(name, options) =>
        match argument_value(args, name, location) {
          Err(error) => Err(error)
          Ok(@json.Json::String(key)) => {
            let chosen = match
              find_in(options, fn(option) { option.0 == key }) {
              Some(option) => Some(option)
              None => find_in(options, fn(option) { option.0 == "other" })
            }
            match chosen {
              Some((_, branch)) =>
                render_parts(branch, args, formatter, locale, pound, location)
              None =>
                Err(
                  render_error(
                    location,
                    "no select branch matched \{name}",
                    "declare an other branch",
                  ),
                )
            }
          }
          Ok(_) =>
            Err(
              render_error(
                location,
                "placeholder \{name} needs a string value for select",
                "pass a string for \{name}",
              ),
            )
        }
    }
    match rendered {
      Ok(text) => out.push(text)
      Err(error) => return Err(error)
    }
  }
  Ok(out.join(""))
}
