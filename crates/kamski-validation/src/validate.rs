use crate::checks::*;
use crate::{Issue, Map, PathSegment, Schema, Value};
use serde_json::json;

/// Validate `value` against `schema`. On success returns the validated
/// value: unknown object keys stripped, absent optional keys dropped,
/// coerce schemas converted. On failure returns 1..=100 issues in
/// declaration / index order. Note there is no `undefined` in JSON values:
/// absence is only meaningful for object fields, so `optional` around a
/// present value (including `null`) delegates to the inner schema.
pub fn validate(schema: &Schema, value: &Value) -> Result<Value, Vec<Issue>> {
    let mut issues = Vec::new();
    let mut path = Vec::new();
    match check(schema, value, &mut path, &mut issues) {
        Some(validated) => Ok(validated),
        None => Err(issues),
    }
}

fn check(
    schema: &Schema,
    value: &Value,
    path: &mut Vec<PathSegment>,
    issues: &mut Vec<Issue>,
) -> Option<Value> {
    if issues.len() >= MAX_ISSUES {
        return None;
    }
    let field = field_name(path);
    match schema {
        Schema::String {
            min_length,
            max_length,
            pattern,
        } => {
            let Some(s) = value.as_str() else {
                push(
                    issues,
                    path,
                    "not_a_string",
                    format!("{field} must be a string"),
                    &[],
                );
                return None;
            };
            // Length counts Unicode scalar values, not UTF-16 code units
            // as JavaScript String.length would.
            let len = s.chars().count();
            let mut ok = true;
            if let Some(min) = min_length
                && len < *min
            {
                push(
                    issues,
                    path,
                    "string_too_short",
                    format!("{field} must be at least {min} characters long"),
                    &[("minLength", json!(min))],
                );
                ok = false;
            }
            if let Some(max) = max_length
                && len > *max
            {
                push(
                    issues,
                    path,
                    "string_too_long",
                    format!("{field} must be at most {max} characters long"),
                    &[("maxLength", json!(max))],
                );
                ok = false;
            }
            if let Some(pattern) = pattern {
                let matched = regex::Regex::new(pattern)
                    .map(|re| re.is_match(s))
                    .unwrap_or(false);
                if !matched {
                    push(
                        issues,
                        path,
                        "pattern_mismatch",
                        format!("{field} does not match the required format"),
                        &[("pattern", json!(pattern))],
                    );
                    ok = false;
                }
            }
            ok.then(|| value.clone())
        }
        Schema::Number { int, min, max } => {
            let Some(n) = value.as_f64().filter(|_| value.is_number()) else {
                push(
                    issues,
                    path,
                    "not_a_number",
                    format!("{field} must be a number"),
                    &[],
                );
                return None;
            };
            check_number(&field, n, *int, *min, *max, path, issues).then(|| normalize_number(n))
        }
        Schema::Boolean => {
            if value.is_boolean() {
                Some(value.clone())
            } else {
                push(
                    issues,
                    path,
                    "not_a_boolean",
                    format!("{field} must be a boolean"),
                    &[],
                );
                None
            }
        }
        Schema::Null => {
            if value.is_null() {
                Some(Value::Null)
            } else {
                push(
                    issues,
                    path,
                    "not_null",
                    format!("{field} must be null"),
                    &[],
                );
                None
            }
        }
        Schema::Literal(expected) => {
            if values_equal(value, expected) {
                Some(value.clone())
            } else {
                push(
                    issues,
                    path,
                    "not_a_literal",
                    format!("{field} must be {expected}"),
                    &[("expected", expected.clone())],
                );
                None
            }
        }
        Schema::Email => match value.as_str() {
            Some(s) if is_email(s) => Some(value.clone()),
            _ => {
                push(
                    issues,
                    path,
                    "invalid_email",
                    format!("{field} must be a valid email address"),
                    &[],
                );
                None
            }
        },
        Schema::Date => match value.as_str() {
            Some(s) if is_date(s) => Some(value.clone()),
            _ => {
                push(
                    issues,
                    path,
                    "invalid_date",
                    format!("{field} must be a valid date (YYYY-MM-DD)"),
                    &[],
                );
                None
            }
        },
        Schema::Object(fields) => {
            let Some(obj) = value.as_object() else {
                push(
                    issues,
                    path,
                    "not_an_object",
                    format!("{field} must be an object"),
                    &[],
                );
                return None;
            };
            let mut out = Map::new();
            let mut ok = true;
            for (name, field_schema) in fields {
                if issues.len() >= MAX_ISSUES {
                    return None;
                }
                match obj.get(name) {
                    Some(field_value) => {
                        path.push(PathSegment::Key(name.clone()));
                        let checked = check(field_schema, field_value, path, issues);
                        path.pop();
                        match checked {
                            Some(v) => {
                                out.insert(name.clone(), v);
                            }
                            None => ok = false,
                        }
                    }
                    None => {
                        if !field_schema.accepts_undefined() {
                            path.push(PathSegment::Key(name.clone()));
                            push(issues, path, "required", format!("{name} is required"), &[]);
                            path.pop();
                            ok = false;
                        }
                    }
                }
            }
            ok.then_some(Value::Object(out))
        }
        Schema::Array {
            inner,
            min_length,
            max_length,
        } => {
            let Some(items) = value.as_array() else {
                push(
                    issues,
                    path,
                    "not_an_array",
                    format!("{field} must be an array"),
                    &[],
                );
                return None;
            };
            let mut ok = true;
            if let Some(min) = min_length
                && items.len() < *min
            {
                push(
                    issues,
                    path,
                    "array_too_short",
                    format!("{field} must contain at least {min} items"),
                    &[("minLength", json!(min))],
                );
                ok = false;
            }
            if let Some(max) = max_length
                && items.len() > *max
            {
                push(
                    issues,
                    path,
                    "array_too_long",
                    format!("{field} must contain at most {max} items"),
                    &[("maxLength", json!(max))],
                );
                ok = false;
            }
            let mut out = Vec::with_capacity(items.len());
            for (index, item) in items.iter().enumerate() {
                if issues.len() >= MAX_ISSUES {
                    return None;
                }
                path.push(PathSegment::Index(index));
                let checked = check(inner, item, path, issues);
                path.pop();
                match checked {
                    Some(v) => out.push(v),
                    None => ok = false,
                }
            }
            ok.then_some(Value::Array(out))
        }
        Schema::Optional(inner) => check(inner, value, path, issues),
        Schema::Union(branches) => {
            for branch in branches {
                let mut branch_issues = Vec::new();
                if let Some(v) = check(branch, value, path, &mut branch_issues) {
                    return Some(v);
                }
            }
            push(
                issues,
                path,
                "no_union_match",
                format!("{field} does not match any of the allowed forms"),
                &[],
            );
            None
        }
        Schema::CoerceNumber { int, min, max } => {
            let parsed = value.as_str().and_then(|s| {
                let trimmed = s.trim();
                if trimmed.is_empty() {
                    return None;
                }
                trimmed.parse::<f64>().ok().filter(|n| n.is_finite())
            });
            let Some(n) = parsed else {
                push(
                    issues,
                    path,
                    "not_a_number",
                    format!("{field} must be a number"),
                    &[],
                );
                return None;
            };
            if check_number(&field, n, *int, *min, *max, path, issues) {
                Some(normalize_number(n))
            } else {
                None
            }
        }
        Schema::CoerceBoolean => {
            let parsed = match value.as_str().map(str::trim) {
                Some("true" | "on") => Some(true),
                Some("false" | "off") => Some(false),
                _ => None,
            };
            match parsed {
                Some(b) => Some(Value::Bool(b)),
                None => {
                    push(
                        issues,
                        path,
                        "not_a_boolean",
                        format!("{field} must be a boolean"),
                        &[],
                    );
                    None
                }
            }
        }
    }
}
