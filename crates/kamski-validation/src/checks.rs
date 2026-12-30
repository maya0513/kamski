use crate::{DeclarationError, Issue, Map, PathSegment, Value, validation_message};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

pub(crate) const MAX_ISSUES: usize = 100;

pub(crate) fn field_name(path: &[PathSegment]) -> String {
    match path.last() {
        Some(PathSegment::Key(key)) => key.clone(),
        Some(PathSegment::Index(index)) => index.to_string(),
        None => "value".to_string(),
    }
}

/// Append an issue whose message comes from the catalog (spec V-03), so
/// the rendered message and `validation_message(code, params)` agree.
pub(crate) fn push(
    issues: &mut Vec<Issue>,
    path: &[PathSegment],
    code: &'static str,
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
    let message = validation_message(code, &params).unwrap_or_else(|| code.to_string());
    issues.push(Issue::new(path.to_vec(), code, message, params));
}

pub(crate) fn check_number(
    n: f64,
    int: bool,
    min: Option<f64>,
    max: Option<f64>,
    path: &[PathSegment],
    issues: &mut Vec<Issue>,
) -> bool {
    let mut ok = true;
    if int && n.fract() != 0.0 {
        push(issues, path, "not_an_integer", &[]);
        ok = false;
    }
    if let Some(min) = min
        && n < min
    {
        push(issues, path, "too_small", &[("min", normalize_number(min))]);
        ok = false;
    }
    if let Some(max) = max
        && n > max
    {
        push(issues, path, "too_big", &[("max", normalize_number(max))]);
        ok = false;
    }
    ok
}

/// Email validation only, no normalization (spec V-08): the value passes
/// through unchanged. Internationalized local parts and domains are
/// accepted; quoted local parts and IP literals are not. Length limits
/// count characters: local at most 64, each domain label at most 63,
/// the whole address at most 254, and the final label is at least two
/// letters.
pub(crate) fn is_email(s: &str) -> bool {
    if s.chars().count() > 254 {
        return false;
    }
    let mut parts = s.split('@');
    let (Some(local), Some(domain), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    let local_len = local.chars().count();
    if local_len == 0
        || local_len > 64
        || local.starts_with('.')
        || local.ends_with('.')
        || local.contains("..")
        || !local
            .chars()
            .all(|c| c.is_alphanumeric() || ".!#$%&'*+/=?^_`{|}~-".contains(c))
    {
        return false;
    }
    let labels: Vec<&str> = domain.split('.').collect();
    if labels.len() < 2 {
        return false;
    }
    labels.iter().all(|label| {
        let len = label.chars().count();
        (1..=63).contains(&len)
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label.chars().all(|c| c.is_alphanumeric() || c == '-')
    }) && labels
        .last()
        .is_some_and(|tld| tld.chars().count() >= 2 && tld.chars().all(|c| c.is_alphabetic()))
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

/// The MIME essence of a content type (spec V-01): parameters dropped,
/// surrounding whitespace trimmed, lowercased. `None` when what remains
/// is not a `type/subtype` pair of token characters.
pub(crate) fn mime_essence(content_type: &str) -> Option<String> {
    let essence = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let (kind, subtype) = essence.split_once('/')?;
    let is_token = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "!#$&^_.+-".contains(c))
    };
    (is_token(kind) && is_token(subtype) && !subtype.contains('/')).then_some(essence)
}

/// Normalize declared file types to essences at declaration time,
/// deduplicating after normalization. An empty list or an entry that is
/// not a MIME type is a declaration error naming the entry.
pub(crate) fn normalize_mime_types(types: &[String]) -> Result<Vec<String>, DeclarationError> {
    if types.is_empty() {
        return Err(DeclarationError(
            "file schema: types is empty, so no file could ever match; \
             declare at least one MIME type or drop types"
                .to_string(),
        ));
    }
    let mut normalized: Vec<String> = Vec::new();
    for declared in types {
        let Some(essence) = mime_essence(declared) else {
            return Err(DeclarationError(format!(
                "file schema: types entry {declared:?} is not a MIME type; \
                 declare essences such as \"text/plain\" or \"image/png\""
            )));
        };
        if !normalized.contains(&essence) {
            normalized.push(essence);
        }
    }
    Ok(normalized)
}

/// Match `pattern` against `s` with a process-wide cache of compiled
/// patterns, so validation does not recompile on every call and a
/// schema carries no match state (spec V-06). The cache is bounded: it
/// is cleared rather than grown past 128 patterns. An invalid pattern
/// (only reachable by constructing `Schema::String` directly, bypassing
/// the builder's declaration check) matches nothing.
pub(crate) fn pattern_matches(pattern: &str, s: &str) -> bool {
    static CACHE: OnceLock<Mutex<HashMap<String, Arc<regex::Regex>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let compiled = {
        let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(re) = guard.get(pattern) {
            Arc::clone(re)
        } else {
            let Ok(re) = regex::Regex::new(pattern) else {
                return false;
            };
            let re = Arc::new(re);
            if guard.len() >= 128 {
                guard.clear();
            }
            guard.insert(pattern.to_string(), Arc::clone(&re));
            re
        }
    };
    compiled.is_match(s)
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
    if n.fract() == 0.0 && n >= i64::MIN as f64 && n < 9223372036854775808.0 {
        Value::Number((n as i64).into())
    } else {
        serde_json::Number::from_f64(n).map_or(Value::Null, Value::Number)
    }
}
