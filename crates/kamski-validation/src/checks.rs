use crate::{Issue, Map, PathSegment, Value};
use serde_json::json;

pub(crate) const MAX_ISSUES: usize = 100;

pub(crate) fn field_name(path: &[PathSegment]) -> String {
    match path.last() {
        Some(PathSegment::Key(key)) => key.clone(),
        Some(PathSegment::Index(index)) => index.to_string(),
        None => "value".to_string(),
    }
}

pub(crate) fn push(
    issues: &mut Vec<Issue>,
    path: &[PathSegment],
    code: &'static str,
    message: String,
    extra: &[(&str, Value)],
) {
    if issues.len() >= MAX_ISSUES {
        return;
    }
    let mut params = Map::new();
    params.insert("field".to_string(), Value::String(field_name(path)));
    for (key, value) in extra {
        params.insert(key.to_string(), value.clone());
    }
    issues.push(Issue::new(path.to_vec(), code, message, params));
}

pub(crate) fn fmt_num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

pub(crate) fn check_number(
    field: &str,
    n: f64,
    int: bool,
    min: Option<f64>,
    max: Option<f64>,
    path: &[PathSegment],
    issues: &mut Vec<Issue>,
) -> bool {
    let mut ok = true;
    if int && n.fract() != 0.0 {
        push(
            issues,
            path,
            "not_an_integer",
            format!("{field} must be an integer"),
            &[],
        );
        ok = false;
    }
    if let Some(min) = min
        && n < min
    {
        push(
            issues,
            path,
            "too_small",
            format!("{field} must be at least {}", fmt_num(min)),
            &[("min", json!(min))],
        );
        ok = false;
    }
    if let Some(max) = max
        && n > max
    {
        push(
            issues,
            path,
            "too_big",
            format!("{field} must be at most {}", fmt_num(max)),
            &[("max", json!(max))],
        );
        ok = false;
    }
    ok
}

pub(crate) fn is_email(s: &str) -> bool {
    let mut parts = s.split('@');
    let (Some(local), Some(domain), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    if local.is_empty()
        || local.starts_with('.')
        || local.ends_with('.')
        || local.contains("..")
        || !local
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".!#$%&'*+/=?^_`{|}~-".contains(c))
    {
        return false;
    }
    let labels: Vec<&str> = domain.split('.').collect();
    if labels.len() < 2 {
        return false;
    }
    labels.iter().all(|label| {
        !label.is_empty()
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    }) && labels
        .last()
        .is_some_and(|tld| tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphabetic()))
}

pub(crate) fn is_date(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let digits = |start: usize, end: usize| -> Option<u32> {
        if bytes[start..end].iter().all(u8::is_ascii_digit) {
            s[start..end].parse().ok()
        } else {
            None
        }
    };
    let (Some(year), Some(month), Some(day)) = (digits(0, 4), digits(5, 7), digits(8, 10)) else {
        return false;
    };
    if year == 0 || !(1..=12).contains(&month) || day == 0 {
        return false;
    }
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days_in_month = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ => {
            if leap {
                29
            } else {
                28
            }
        }
    };
    day <= days_in_month
}

/// Equality with JavaScript number semantics: 1 and 1.0 are the same
/// number, where serde_json's derived equality distinguishes them.
pub(crate) fn values_equal(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => {
            x.as_i64().zip(y.as_i64()).is_some_and(|(x, y)| x == y)
                || x.as_u64().zip(y.as_u64()).is_some_and(|(x, y)| x == y)
                || x.as_f64() == y.as_f64()
        }
        (Value::Array(xs), Value::Array(ys)) => {
            xs.len() == ys.len() && xs.iter().zip(ys).all(|(x, y)| values_equal(x, y))
        }
        (Value::Object(xs), Value::Object(ys)) => {
            xs.len() == ys.len()
                && xs
                    .iter()
                    .all(|(k, x)| ys.get(k).is_some_and(|y| values_equal(x, y)))
        }
        _ => a == b,
    }
}

/// JavaScript has one number type and JSON.stringify(2.0) is "2", so an
/// integral value is emitted as an integer rather than 2.0.
pub(crate) fn normalize_number(n: f64) -> Value {
    if n.fract() == 0.0 && n >= i64::MIN as f64 && n <= i64::MAX as f64 {
        Value::Number((n as i64).into())
    } else {
        serde_json::Number::from_f64(n).map_or(Value::Null, Value::Number)
    }
}
