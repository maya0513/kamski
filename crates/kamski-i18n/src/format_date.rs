use crate::format::{DateStyle, DateTime};
use crate::locale::Locale;

const EN_MONTHS_SHORT: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const EN_MONTHS_LONG: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];
const EN_WEEKDAYS: [&str; 7] = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];
const JA_WEEKDAYS: [&str; 7] = ["日", "月", "火", "水", "木", "金", "土"];

pub(crate) fn format_date(locale: &Locale, value: DateTime, style: DateStyle) -> String {
    if locale.language() == "ja" {
        return match style {
            DateStyle::Short | DateStyle::Medium => {
                format!("{}/{:02}/{:02}", value.year, value.month, value.day)
            }
            DateStyle::Long => {
                format!("{}年{}月{}日", value.year, value.month, value.day)
            }
            DateStyle::Full => format!(
                "{}年{}月{}日{}曜日",
                value.year,
                value.month,
                value.day,
                JA_WEEKDAYS[value.weekday()]
            ),
        };
    }
    let month_short = EN_MONTHS_SHORT[(value.month - 1) as usize];
    let month_long = EN_MONTHS_LONG[(value.month - 1) as usize];
    match style {
        DateStyle::Short => format!(
            "{}/{}/{:02}",
            value.month,
            value.day,
            value.year.rem_euclid(100)
        ),
        DateStyle::Medium => format!("{month_short} {}, {}", value.day, value.year),
        DateStyle::Long => format!("{month_long} {}, {}", value.day, value.year),
        DateStyle::Full => format!(
            "{}, {month_long} {}, {}",
            EN_WEEKDAYS[value.weekday()],
            value.day,
            value.year
        ),
    }
}

pub(crate) fn format_time(locale: &Locale, value: DateTime, style: DateStyle) -> String {
    if locale.language() == "ja" {
        return match style {
            DateStyle::Short => format!("{}:{:02}", value.hour, value.minute),
            _ => format!("{}:{:02}:{:02}", value.hour, value.minute, value.second),
        };
    }
    let period = if value.hour < 12 { "AM" } else { "PM" };
    let hour12 = match value.hour % 12 {
        0 => 12,
        h => h,
    };
    match style {
        DateStyle::Short => format!("{hour12}:{:02} {period}", value.minute),
        _ => format!("{hour12}:{:02}:{:02} {period}", value.minute, value.second),
    }
}
