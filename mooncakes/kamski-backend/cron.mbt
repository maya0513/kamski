/// Cron schedules (B-43). UTC only, declared as such; five numeric
/// fields with lists, ranges, and steps. Names, aliases, and the
/// L/W/#/? extensions are declaration errors, as is a step without
/// a range, which names its replacement form. A day field is
/// restricted when it does not cover every day, whatever its
/// spelling; when both day fields are restricted, either matching
/// fires, once.

///|
pub struct CronExpr {
  source : String
  minutes : Array[Int32]
  hours : Array[Int32]
  days_of_month : Array[Int32]
  months : Array[Int32]
  days_of_week : Array[Int32]
  dom_restricted : Bool
  dow_restricted : Bool
}

///|
pub fn CronExpr::source(self : CronExpr) -> String {
  self.source
}

///|
fn cron_field(
  text : String,
  low : Int32,
  high : Int32,
  name : String,
  source : String,
) -> Result[Array[Int32], @validation.DeclarationError] {
  let values : Array[Int32] = []
  for part in split_char(text, ',') {
    if part.is_empty() {
      return Err(cron_error(source, "an empty list entry in the \{name} field"))
    }
    let (range_text, step) = match part.find("/") {
      Some(at) => {
        let step_text = part[at + 1:].to_owned()
        match parse_int64(step_text) {
          Some(value) if value >= 1L && value <= 1000L =>
            (part[0:at].to_owned(), value.to_int())
          _ =>
            return Err(
              cron_error(
                source,
                "step \{step_text} in the \{name} field is not a positive number",
              ),
            )
        }
      }
      None => (part, 1)
    }
    let (start, end) = if range_text == "*" {
      (low, high)
    } else if range_text.contains("-") {
      let bounds = split_char(range_text, '-')
      if bounds.length() != 2 {
        return Err(
          cron_error(
            source,
            "range \{range_text} in the \{name} field is malformed",
          ),
        )
      }
      match (parse_int64(bounds[0]), parse_int64(bounds[1])) {
        (Some(a), Some(b)) => (a.to_int(), b.to_int())
        _ =>
          return Err(
            cron_error(
              source,
              "range \{range_text} in the \{name} field is not numeric",
            ),
          )
      }
    } else {
      match parse_int64(range_text) {
        Some(value) => {
          if part.contains("/") {
            return Err(
              decl_error(
                "invalid_cron",
                "cron \{source}",
                "step form \{part} in the \{name} field has no range",
                "write \{range_text}-\{high}/\{step} or */\{step} instead",
              ),
            )
          }
          (value.to_int(), value.to_int())
        }
        None =>
          return Err(
            cron_error(
              source,
              "\{range_text} in the \{name} field is not a number; names and aliases are not supported",
            ),
          )
      }
    }
    if start < low || end > high || start > end {
      return Err(
        cron_error(
          source,
          "\{part} in the \{name} field is outside \{low}-\{high}",
        ),
      )
    }
    let mut value = start
    while value <= end {
      if !values.contains(value) {
        values.push(value)
      }
      value += step
    }
  }
  values.sort()
  Ok(values)
}

///|
fn cron_error(source : String, cause : String) -> @validation.DeclarationError {
  decl_error(
    "invalid_cron",
    "cron \{source}",
    cause,
    "declare five numeric fields: minute hour day-of-month month day-of-week, UTC",
  )
}

///|
/// Parses a cron expression. `time_zone` must be declared "UTC";
/// local time declarations do not exist (B-43).
pub fn parse_cron(
  source : String,
  time_zone~ : String,
) -> Result[CronExpr, @validation.DeclarationError] {
  if time_zone != "UTC" {
    return Err(
      decl_error(
        "invalid_cron",
        "cron \{source}",
        "time zone \{time_zone} is declared; cron is UTC only",
        "declare time_zone: \"UTC\"",
      ),
    )
  }
  let fields = split_char(trim(source), ' ').filter(fn(f) { !f.is_empty() })
  if fields.length() != 5 {
    return Err(
      cron_error(
        source,
        "\{fields.length()} fields are declared; cron has five fields and no seconds field",
      ),
    )
  }
  let minutes = match cron_field(fields[0], 0, 59, "minute", source) {
    Ok(values) => values
    Err(error) => return Err(error)
  }
  let hours = match cron_field(fields[1], 0, 23, "hour", source) {
    Ok(values) => values
    Err(error) => return Err(error)
  }
  let days_of_month = match
    cron_field(fields[2], 1, 31, "day-of-month", source) {
    Ok(values) => values
    Err(error) => return Err(error)
  }
  let months = match cron_field(fields[3], 1, 12, "month", source) {
    Ok(values) => values
    Err(error) => return Err(error)
  }
  let raw_dow = match cron_field(fields[4], 0, 7, "day-of-week", source) {
    Ok(values) => values
    Err(error) => return Err(error)
  }
  let days_of_week : Array[Int32] = []
  for day in raw_dow {
    let normalized = if day == 7 { 0 } else { day }
    if !days_of_week.contains(normalized) {
      days_of_week.push(normalized)
    }
  }
  days_of_week.sort()
  Ok({
    source,
    minutes,
    hours,
    days_of_month,
    months,
    days_of_week,
    dom_restricted: days_of_month.length() < 31,
    dow_restricted: days_of_week.length() < 7,
  })
}

///|
fn month_day_from_days(days : Int64) -> (Int64, Int64) {
  // The civil-from-days conversion, reduced to month and day:
  // cron matching never needs the year.
  let z = days + 719468L
  let era = (if z >= 0L { z } else { z - 146096L }) / 146097L
  let doe = z - era * 146097L
  let yoe = (doe - doe / 1460L + doe / 36524L - doe / 146096L) / 365L
  let doy = doe - (365L * yoe + yoe / 4L - yoe / 100L)
  let mp = (5L * doy + 2L) / 153L
  let day = doy - (153L * mp + 2L) / 5L + 1L
  let month = if mp < 10L { mp + 3L } else { mp - 9L }
  (month, day)
}

///|
fn floor_div(a : Int64, b : Int64) -> Int64 {
  let q = a / b
  if a % b != 0L && (a < 0L) != (b < 0L) {
    q - 1L
  } else {
    q
  }
}

///|
fn CronExpr::day_matches(self : CronExpr, days : Int64) -> Bool {
  let (month, day) = month_day_from_days(days)
  if !self.months.contains(month.to_int()) {
    return false
  }
  let dom_match = self.days_of_month.contains(day.to_int())
  // 1970-01-01 was a Thursday (day of week 4).
  let dow = ((days % 7L + 7L) % 7L + 4L) % 7L
  let dow_match = self.days_of_week.contains(dow.to_int())
  match (self.dom_restricted, self.dow_restricted) {
    (true, true) => dom_match || dow_match
    (true, false) => dom_match
    (false, true) => dow_match
    (false, false) => true
  }
}

///|
/// Whether the expression fires at this epoch millisecond (the
/// instant must be a whole minute).
pub fn CronExpr::matches(self : CronExpr, epoch_ms : Int64) -> Bool {
  if epoch_ms % 60000L != 0L {
    return false
  }
  let minutes_total = floor_div(epoch_ms, 60000L)
  let days = floor_div(minutes_total, 1440L)
  let minute_of_day = (minutes_total - days * 1440L).to_int()
  self.day_matches(days) &&
  self.hours.contains(minute_of_day / 60) &&
  self.minutes.contains(minute_of_day % 60)
}

///|
/// The next firing strictly after the given instant, in epoch
/// milliseconds UTC.
pub fn CronExpr::next_after(self : CronExpr, epoch_ms : Int64) -> Int64 {
  let start_minute = floor_div(epoch_ms, 60000L) + 1L
  let start_day = floor_div(start_minute, 1440L)
  for offset in 0..<(366 * 5) {
    let days = start_day + offset.to_int64()
    if self.day_matches(days) {
      for hour in self.hours {
        for minute in self.minutes {
          let candidate = days * 1440L + (hour * 60 + minute).to_int64()
          if candidate >= start_minute {
            return candidate * 60000L
          }
        }
      }
    }
  }
  // Unreachable for a valid expression within five years; the
  // farthest candidate is returned rather than a fabricated time.
  (start_day + 366L * 5L) * 86400000L
}

///|
/// Trigger expressions for a generated schedule. When both day
/// fields are restricted, two triggers (day-of-month side and
/// day-of-week side) cover the OR; occurrence identity dedupes a
/// day both sides fire, so the job runs once (B-43, B-44).
pub fn CronExpr::trigger_expressions(self : CronExpr) -> Array[String] {
  if self.dom_restricted && self.dow_restricted {
    let fields = split_char(trim(self.source), ' ').filter(fn(f) {
      !f.is_empty()
    })
    [
      fields[0] + " " + fields[1] + " " + fields[2] + " " + fields[3] + " *",
      fields[0] + " " + fields[1] + " * " + fields[3] + " " + fields[4],
    ]
  } else {
    [self.source]
  }
}

///|
/// The latest firing at or before the given instant, if one exists
/// within five years.
pub fn CronExpr::prev_at_or_before(self : CronExpr, epoch_ms : Int64) -> Int64? {
  let start_minute = floor_div(epoch_ms, 60000L)
  let start_day = floor_div(start_minute, 1440L)
  for offset in 0..<(366 * 5) {
    let days = start_day - offset.to_int64()
    if self.day_matches(days) {
      let mut best : Int64? = None
      for hour in self.hours {
        for minute in self.minutes {
          let candidate = days * 1440L + (hour * 60 + minute).to_int64()
          if candidate <= start_minute {
            best = Some(candidate)
          }
        }
      }
      match best {
        Some(candidate) => return Some(candidate * 60000L)
        None => ()
      }
    }
  }
  None
}
