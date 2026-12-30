use crate::format::{NumberStyle, PluralCategory};
use crate::locale::Locale;

/// Round half away from zero at `digits` fraction digits, matching Intl.
fn round_to(value: f64, digits: u32) -> f64 {
    let factor = 10f64.powi(digits as i32);
    (value * factor).round() / factor
}

fn grouped(value: f64, min_fraction: u32, max_fraction: u32) -> String {
    if !value.is_finite() {
        return if value.is_nan() {
            "NaN".to_string()
        } else if value > 0.0 {
            "∞".to_string()
        } else {
            "-∞".to_string()
        };
    }
    let rounded = round_to(value, max_fraction);
    let sign = if rounded < 0.0 || (rounded == 0.0 && value.is_sign_negative()) {
        "-"
    } else {
        ""
    };
    let text = format!("{:.*}", max_fraction as usize, rounded.abs());
    let (int_part, frac_part) = match text.split_once('.') {
        Some((int, frac)) => (int.to_string(), frac.to_string()),
        None => (text, String::new()),
    };
    let mut grouped_int = String::new();
    for (index, ch) in int_part.chars().enumerate() {
        if index > 0 && (int_part.len() - index) % 3 == 0 {
            grouped_int.push(',');
        }
        grouped_int.push(ch);
    }
    let mut frac = frac_part;
    while (frac.len() as u32) > min_fraction && frac.ends_with('0') {
        frac.pop();
    }
    while (frac.len() as u32) < min_fraction {
        frac.push('0');
    }
    if frac.is_empty() {
        format!("{sign}{grouped_int}")
    } else {
        format!("{sign}{grouped_int}.{frac}")
    }
}

/// (symbol, fraction digits) for currencies the built-in formatter knows.
/// Unknown codes render as the code itself with 2 fraction digits, the
/// Intl fallback shape.
fn currency_parts(code: &str, locale: &Locale) -> (String, u32) {
    let ja = locale.language() == "ja";
    match code {
        "JPY" => ("¥".to_string(), 0),
        "KRW" => ("₩".to_string(), 0),
        "USD" => (if ja { "US$".into() } else { "$".into() }, 2),
        "EUR" => ("€".to_string(), 2),
        "GBP" => ("£".to_string(), 2),
        "CNY" => ("CN¥".to_string(), 2),
        "BHD" | "KWD" | "OMR" => (format!("{code} "), 3),
        _ => (format!("{code} "), 2),
    }
}

pub(crate) fn format_number(locale: &Locale, value: f64, style: &NumberStyle) -> String {
    match style {
        NumberStyle::Decimal => grouped(value, 0, 3),
        NumberStyle::Integer => grouped(value, 0, 0),
        NumberStyle::Percent => format!("{}%", grouped(value * 100.0, 0, 0)),
        NumberStyle::Currency(code) => {
            let (symbol, digits) = currency_parts(code, locale);
            let amount = grouped(value.abs(), digits, digits);
            if value.is_sign_negative() {
                format!("-{symbol}{amount}")
            } else {
                format!("{symbol}{amount}")
            }
        }
    }
}

pub(crate) fn plural_category(locale: &Locale, value: f64, ordinal: bool) -> PluralCategory {
    match locale.language() {
        "ja" => PluralCategory::Other,
        // English (and the fallback for any locale a custom catalog let
        // through): CLDR cardinal one = i is 1 and v is 0.
        _ if !ordinal => {
            if value == 1.0 {
                PluralCategory::One
            } else {
                PluralCategory::Other
            }
        }
        _ => {
            if value.fract() != 0.0 || value < 0.0 {
                return PluralCategory::Other;
            }
            let n = value as i64;
            match (n % 10, n % 100) {
                (1, m) if m != 11 => PluralCategory::One,
                (2, m) if m != 12 => PluralCategory::Two,
                (3, m) if m != 13 => PluralCategory::Few,
                _ => PluralCategory::Other,
            }
        }
    }
}
