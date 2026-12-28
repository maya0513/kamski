use crate::locale::Locale;
use kamski_validation::DeclarationError;

/// A civil (wall-clock) date-time value for message arguments. Time zones
/// are the caller's concern: convert to the reader's zone before formatting.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DateTime {
    pub year: i32,
    pub month: u32,
    pub day: u32,
    pub hour: u32,
    pub minute: u32,
    pub second: u32,
}

pub(crate) fn is_leap(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

pub(crate) fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap(year) => 29,
        2 => 28,
        _ => 0,
    }
}

impl DateTime {
    pub fn new(
        year: i32,
        month: u32,
        day: u32,
        hour: u32,
        minute: u32,
        second: u32,
    ) -> Result<DateTime, DeclarationError> {
        let value = DateTime {
            year,
            month,
            day,
            hour,
            minute,
            second,
        };
        if !(1..=9999).contains(&year)
            || !(1..=12).contains(&month)
            || day == 0
            || day > days_in_month(year, month)
            || hour > 23
            || minute > 59
            || second > 59
        {
            return Err(DeclarationError(format!(
                "date-time {value:?} is not a real calendar date-time; \
                 check month/day (including leap years) and 24-hour time ranges"
            )));
        }
        Ok(value)
    }

    pub fn date(year: i32, month: u32, day: u32) -> Result<DateTime, DeclarationError> {
        DateTime::new(year, month, day, 0, 0, 0)
    }

    /// ISO 8601 rendering, used for a bare `{arg}` date argument.
    pub fn to_iso_string(&self) -> String {
        format!(
            "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}",
            self.year, self.month, self.day, self.hour, self.minute, self.second
        )
    }

    /// 0 = Sunday. Sakamoto's algorithm.
    pub(crate) fn weekday(&self) -> usize {
        const OFFSETS: [i32; 12] = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
        let mut year = self.year;
        if self.month < 3 {
            year -= 1;
        }
        ((year + year / 4 - year / 100
            + year / 400
            + OFFSETS[(self.month - 1) as usize]
            + self.day as i32)
            % 7) as usize
    }
}

/// How a number argument is rendered.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NumberStyle {
    /// Grouped decimal, up to 3 fraction digits (Intl default).
    Decimal,
    Integer,
    Percent,
    /// ISO 4217 code, e.g. `"JPY"`.
    Currency(String),
}

/// How a date or time argument is rendered.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DateStyle {
    Short,
    Medium,
    Long,
    Full,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PluralCategory {
    Zero,
    One,
    Two,
    Few,
    Many,
    Other,
}

impl PluralCategory {
    pub fn keyword(&self) -> &'static str {
        match self {
            PluralCategory::Zero => "zero",
            PluralCategory::One => "one",
            PluralCategory::Two => "two",
            PluralCategory::Few => "few",
            PluralCategory::Many => "many",
            PluralCategory::Other => "other",
        }
    }
}

/// The seam between message evaluation and locale data. The default
/// implementation covers English and Japanese; other locales are a
/// declaration error at catalog construction unless the application
/// supplies its own formatter (e.g. backed by ICU4X) through this trait.
pub trait LocaleFormatter: Send + Sync {
    /// Reject locales this formatter cannot render. Called for every
    /// declared locale when a catalog is built, so an unsupported locale
    /// fails at startup, not on the first request.
    fn ensure_supported(&self, locale: &Locale) -> Result<(), DeclarationError>;

    fn format_number(&self, locale: &Locale, value: f64, style: &NumberStyle) -> String;
    fn format_date(&self, locale: &Locale, value: DateTime, style: DateStyle) -> String;
    fn format_time(&self, locale: &Locale, value: DateTime, style: DateStyle) -> String;
    fn plural_category(&self, locale: &Locale, value: f64, ordinal: bool) -> PluralCategory;
}

/// Built-in formatter for `en` and `ja` (any script/region/variant of
/// either renders with that language's rules).
#[derive(Clone, Copy, Debug, Default)]
pub struct DefaultFormatter;

fn unsupported(locale: &Locale) -> DeclarationError {
    DeclarationError(format!(
        "locale {locale} has no built-in number/date/plural rules \
         (built in: en, ja); remove it from the declaration or supply a \
         custom LocaleFormatter that supports it"
    ))
}

impl LocaleFormatter for DefaultFormatter {
    fn ensure_supported(&self, locale: &Locale) -> Result<(), DeclarationError> {
        match locale.language() {
            "en" | "ja" => Ok(()),
            _ => Err(unsupported(locale)),
        }
    }

    fn format_number(&self, locale: &Locale, value: f64, style: &NumberStyle) -> String {
        crate::format_number::format_number(locale, value, style)
    }

    fn format_date(&self, locale: &Locale, value: DateTime, style: DateStyle) -> String {
        crate::format_date::format_date(locale, value, style)
    }

    fn format_time(&self, locale: &Locale, value: DateTime, style: DateStyle) -> String {
        crate::format_date::format_time(locale, value, style)
    }

    fn plural_category(&self, locale: &Locale, value: f64, ordinal: bool) -> PluralCategory {
        crate::format_number::plural_category(locale, value, ordinal)
    }
}
