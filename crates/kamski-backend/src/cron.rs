//! Cron expressions in UTC (spec B-43): five numeric fields, `*`,
//! lists, ranges, and steps `*/n` / `a-b/n`. Names, aliases, and the
//! `L`/`W`/`#`/`?` extensions are declaration errors. A day field is
//! restricted when it does not cover every day, however spelled;
//! when both day fields are restricted a day matches when either
//! matches (OR semantics).
//!
//! Times are Unix epoch seconds; the calendar conversion is the
//! proleptic Gregorian calendar in UTC.

use kamski_core::DeclarationError;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CronExpr {
    source: String,
    minutes: Vec<u32>,
    hours: Vec<u32>,
    days_of_month: Vec<u32>,
    months: Vec<u32>,
    days_of_week: Vec<u32>,
    dom_restricted: bool,
    dow_restricted: bool,
}

struct FieldSpec {
    name: &'static str,
    min: u32,
    max: u32,
}

const FIELDS: [FieldSpec; 5] = [
    FieldSpec {
        name: "minute",
        min: 0,
        max: 59,
    },
    FieldSpec {
        name: "hour",
        min: 0,
        max: 23,
    },
    FieldSpec {
        name: "day-of-month",
        min: 1,
        max: 31,
    },
    FieldSpec {
        name: "month",
        min: 1,
        max: 12,
    },
    FieldSpec {
        name: "day-of-week",
        min: 0,
        max: 7,
    },
];

impl CronExpr {
    pub fn parse(source: &str) -> Result<CronExpr, DeclarationError> {
        Self::parse_with_time_zone(source, "UTC")
    }

    pub fn parse_with_time_zone(
        source: &str,
        time_zone: &str,
    ) -> Result<CronExpr, DeclarationError> {
        if time_zone != "UTC" {
            return Err(DeclarationError(format!(
                "cron schedule time zone {time_zone:?} is not supported; cron \
                 expressions always run in UTC, so convert the local time to \
                 UTC in the declaration and declare timeZone \"UTC\""
            )));
        }
        let fail =
            |message: String| DeclarationError(format!("cron expression {source:?}: {message}"));
        if source.trim().starts_with('@') {
            return Err(fail(
                "aliases such as @daily are not accepted; write the five fields, \
                 for example \"0 0 * * *\""
                    .into(),
            ));
        }
        let fields: Vec<&str> = source.split_whitespace().collect();
        if fields.len() != 5 {
            return Err(fail(format!(
                "has {} fields; declare exactly five: minute hour day-of-month \
                 month day-of-week, with no seconds or year field",
                fields.len()
            )));
        }
        let mut parsed = Vec::new();
        for (field, spec) in fields.iter().zip(FIELDS.iter()) {
            parsed.push(parse_field(field, spec).map_err(fail)?);
        }
        let mut parsed = parsed.into_iter();
        let minutes = parsed.next().unwrap();
        let hours = parsed.next().unwrap();
        let days_of_month = parsed.next().unwrap();
        let months = parsed.next().unwrap();
        let mut days_of_week = parsed.next().unwrap();
        // 0 and 7 are both Sunday.
        for day in &mut days_of_week {
            if *day == 7 {
                *day = 0;
            }
        }
        days_of_week.sort_unstable();
        days_of_week.dedup();
        let dom_restricted = days_of_month.len() != 31;
        let dow_restricted = days_of_week.len() != 7;
        Ok(CronExpr {
            source: source.to_string(),
            minutes,
            hours,
            days_of_month,
            months,
            days_of_week,
            dom_restricted,
            dow_restricted,
        })
    }

    pub fn source(&self) -> &str {
        &self.source
    }

    pub fn matches(&self, epoch_seconds: i64) -> bool {
        let (days, seconds) = split_epoch(epoch_seconds);
        if seconds % 60 != 0 {
            return false;
        }
        let minute = (seconds / 60 % 60) as u32;
        let hour = (seconds / 3600) as u32;
        self.minutes.contains(&minute) && self.hours.contains(&hour) && self.day_matches(days)
    }

    fn day_matches(&self, days: i64) -> bool {
        let (_, month, day) = civil_from_days(days);
        if !self.months.contains(&month) {
            return false;
        }
        let dom = self.days_of_month.contains(&day);
        let dow = self.days_of_week.contains(&weekday(days));
        match (self.dom_restricted, self.dow_restricted) {
            (true, true) => dom || dow,
            (true, false) => dom,
            (false, true) => dow,
            (false, false) => true,
        }
    }

    /// The first firing strictly after `epoch_seconds`, or `None`
    /// when the expression can never fire within ten years (such as
    /// February 30).
    pub fn next_after(&self, epoch_seconds: i64) -> Option<i64> {
        let start_minute = epoch_seconds.div_euclid(60) + 1;
        let (start_day, _) = split_epoch(start_minute * 60);
        for offset in 0..(366 * 10) {
            let day = start_day + offset;
            if !self.day_matches(day) {
                continue;
            }
            for hour in &self.hours {
                for minute in &self.minutes {
                    let candidate = day * 86400 + i64::from(*hour) * 3600 + i64::from(*minute) * 60;
                    if candidate >= start_minute * 60 {
                        return Some(candidate);
                    }
                }
            }
        }
        None
    }

    /// The last firing strictly before `epoch_seconds`.
    pub fn previous_before(&self, epoch_seconds: i64) -> Option<i64> {
        let end_minute = (epoch_seconds - 1).div_euclid(60);
        let (start_day, _) = split_epoch(end_minute * 60);
        for offset in 0..(366 * 10) {
            let day = start_day - offset;
            if !self.day_matches(day) {
                continue;
            }
            for hour in self.hours.iter().rev() {
                for minute in self.minutes.iter().rev() {
                    let candidate = day * 86400 + i64::from(*hour) * 3600 + i64::from(*minute) * 60;
                    if candidate <= end_minute * 60 {
                        return Some(candidate);
                    }
                }
            }
        }
        None
    }

    /// Firings in `(from, to]`, oldest first, capped so a catch-up
    /// scan stays bounded.
    pub fn occurrences_between(&self, from: i64, to: i64, cap: usize) -> Vec<i64> {
        let mut out = Vec::new();
        let mut cursor = from;
        while out.len() < cap {
            match self.next_after(cursor) {
                Some(next) if next <= to => {
                    out.push(next);
                    cursor = next;
                }
                _ => break,
            }
        }
        out
    }
}

fn parse_field(field: &str, spec: &FieldSpec) -> Result<Vec<u32>, String> {
    let mut values: Vec<u32> = Vec::new();
    for item in field.split(',') {
        if item.is_empty() {
            return Err(format!(
                "{} field {field:?} has an empty list entry; remove the extra comma",
                spec.name
            ));
        }
        let (base, step) = match item.split_once('/') {
            Some((base, step)) => {
                let step: u32 = step
                    .parse()
                    .map_err(|_| format!("{} step {step:?} is not a number", spec.name))?;
                if step == 0 {
                    return Err(format!(
                        "{} step 0 never advances; declare a step of 1 or more",
                        spec.name
                    ));
                }
                (base, step)
            }
            None => (item, 1),
        };
        let (low, high) = if base == "*" {
            (spec.min, spec.max)
        } else if let Some((low, high)) = base.split_once('-') {
            (parse_value(low, spec)?, parse_value(high, spec)?)
        } else {
            let value = parse_value(base, spec)?;
            if item.contains('/') {
                return Err(format!(
                    "{} field {item:?} steps without a range, which dialects \
                     disagree on; write \"*/{step}\" or \"{value}-{}/{step}\"",
                    spec.name, spec.max
                ));
            }
            (value, value)
        };
        if low > high {
            return Err(format!(
                "{} range {low}-{high} runs backwards; write the smaller value first",
                spec.name
            ));
        }
        let mut value = low;
        while value <= high {
            if !values.contains(&value) {
                values.push(value);
            }
            value += step;
        }
    }
    values.sort_unstable();
    Ok(values)
}

fn parse_value(text: &str, spec: &FieldSpec) -> Result<u32, String> {
    if text.chars().any(|c| c.is_ascii_alphabetic()) {
        return Err(format!(
            "{} value {text:?} is a name; values are numeric only ({}-{}), so \
             write the number",
            spec.name, spec.min, spec.max
        ));
    }
    if text.contains(['L', 'W', '#', '?']) {
        return Err(format!(
            "{} value {text:?} uses an extension that is not accepted; write \
             numeric values, ranges, lists, or steps",
            spec.name
        ));
    }
    let value: u32 = text.parse().map_err(|_| {
        format!(
            "{} value {text:?} is not a number in {}-{}",
            spec.name, spec.min, spec.max
        )
    })?;
    if value < spec.min || value > spec.max {
        return Err(format!(
            "{} value {value} is out of range {}-{}",
            spec.name, spec.min, spec.max
        ));
    }
    Ok(value)
}

fn split_epoch(epoch_seconds: i64) -> (i64, i64) {
    (
        epoch_seconds.div_euclid(86400),
        epoch_seconds.rem_euclid(86400),
    )
}

/// Weekday of a day count, 0 = Sunday. Epoch day 0 was a Thursday.
fn weekday(days: i64) -> u32 {
    (days + 4).rem_euclid(7) as u32
}

/// Days since epoch to (year, month, day), proleptic Gregorian
/// (Howard Hinnant's civil-from-days algorithm).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let day_of_era = z.rem_euclid(146097);
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36524 - day_of_era / 146096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = (day_of_year - (153 * month_prime + 2) / 5 + 1) as u32;
    let month = if month_prime < 10 {
        month_prime + 3
    } else {
        month_prime - 9
    } as u32;
    (if month <= 2 { year + 1 } else { year }, month, day)
}
