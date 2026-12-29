use crate::checks::*;
use crate::{Issue, Map, PathSegment, Schema, Value};
use serde_json::json;

/// Validate `value` against `schema`. On success returns the validated
/// value: unknown object keys stripped, absent optional keys dropped,
/// coerce schemas converted, file objects passed through with their
/// transport payload. On failure returns 1..=100 issues in declaration /
/// index order. Note there is no `undefined` in JSON values: absence is
/// only meaningful for object fields, so `optional` around a present
/// value (including `null`) delegates to the inner schema.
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
    match schema {
        Schema::String {
            min_length,
            max_length,
            pattern,
        } => {
            let Some(s) = value.as_str() else {
                push(issues, path, "not_a_string", &[]);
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
                    &[("maxLength", json!(max))],
                );
                ok = false;
            }
            if let Some(pattern) = pattern
                && !pattern_matches(pattern, s)
            {
                push(issues, path, "pattern_mismatch", &[]);
                ok = false;
            }
            ok.then(|| value.clone())
        }
        Schema::Number { int, min, max } => {
            let Some(n) = value.as_f64().filter(|_| value.is_number()) else {
                push(issues, path, "not_a_number", &[]);
                return None;
            };
            check_number(n, *int, *min, *max, path, issues).then(|| normalize_number(n))
        }
        Schema::Boolean => {
            if value.is_boolean() {
                Some(value.clone())
            } else {
                push(issues, path, "not_a_boolean", &[]);
                None
            }
        }
        Schema::Null => {
            if value.is_null() {
                Some(Value::Null)
            } else {
                push(issues, path, "not_null", &[]);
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
                    &[("expected", expected.clone())],
                );
                None
            }
        }
        Schema::Email => match value.as_str() {
            Some(s) if is_email(s) => Some(value.clone()),
            _ => {
                push(issues, path, "invalid_email", &[]);
                None
            }
        },
        Schema::Date => match value.as_str() {
            Some(s) if is_date(s) => Some(value.clone()),
            _ => {
                push(issues, path, "invalid_date", &[]);
                None
            }
        },
        Schema::Object(fields) => {
            let Some(obj) = value.as_object() else {
                push(issues, path, "not_an_object", &[]);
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
                            push(issues, path, "required", &[]);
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
                push(issues, path, "not_an_array", &[]);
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
                    &[("minLength", json!(min))],
                );
                ok = false;
            }
            if let Some(max) = max_length
                && items.len() > *max
            {
                push(issues, path, "array_too_long", &[("maxLength", json!(max))]);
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
        Schema::Optional(inner) | Schema::Undescribed(inner) => check(inner, value, path, issues),
        Schema::Union(branches) => {
            for branch in branches {
                let mut branch_issues = Vec::new();
                if let Some(v) = check(branch, value, path, &mut branch_issues) {
                    return Some(v);
                }
            }
            push(issues, path, "no_union_match", &[]);
            None
        }
        Schema::CoerceNumber { int, min, max } => {
            // Coerce reads the string form a transport delivered; a
            // non-string is a type error, not a parse failure (V-09).
            let Some(s) = value.as_str() else {
                push(issues, path, "not_a_string", &[]);
                return None;
            };
            let trimmed = s.trim();
            let parsed = if trimmed.is_empty() {
                None
            } else {
                trimmed.parse::<f64>().ok().filter(|n| n.is_finite())
            };
            let Some(n) = parsed else {
                push(issues, path, "not_a_number", &[]);
                return None;
            };
            check_number(n, *int, *min, *max, path, issues).then(|| normalize_number(n))
        }
        Schema::CoerceBoolean => {
            let Some(s) = value.as_str() else {
                push(issues, path, "not_a_string", &[]);
                return None;
            };
            match s.trim() {
                "true" | "on" => Some(Value::Bool(true)),
                "false" | "off" => Some(Value::Bool(false)),
                _ => {
                    push(issues, path, "not_a_boolean", &[]);
                    None
                }
            }
        }
        Schema::File { max_size, types } => check_file(*max_size, types, value, path, issues),
        Schema::Reference { collection } => match value.as_str() {
            Some(id) if !id.trim().is_empty() => Some(value.clone()),
            _ => {
                push(
                    issues,
                    path,
                    "not_a_reference",
                    &[("collection", json!(collection))],
                );
                None
            }
        },
    }
}

/// File structure and constraints (spec V-01): an object with string
/// `name`/`type` and a non-negative integer `size`. Anything else is
/// `not_a_file`; size and type violations are reported together. The
/// whole object passes through, so the readable payload the transport
/// attached beside name/type/size reaches the handler.
fn check_file(
    max_size: Option<u64>,
    types: &Option<Vec<String>>,
    value: &Value,
    path: &[PathSegment],
    issues: &mut Vec<Issue>,
) -> Option<Value> {
    let structure = value.as_object().and_then(|obj| {
        let name = obj.get("name")?.as_str()?;
        let kind = obj.get("type")?.as_str()?;
        let size = obj
            .get("size")?
            .as_f64()
            .filter(|_| obj.get("size").is_some_and(Value::is_number))?;
        (size >= 0.0 && size.fract() == 0.0).then_some((name, kind, size))
    });
    let Some((_name, kind, size)) = structure else {
        push(issues, path, "not_a_file", &[]);
        return None;
    };
    let mut ok = true;
    if let Some(max_size) = max_size
        && size > max_size as f64
    {
        push(
            issues,
            path,
            "file_too_large",
            &[("maxSize", json!(max_size))],
        );
        ok = false;
    }
    if let Some(types) = types {
        // Declared types are normalized by the builder; normalize again
        // here so a directly constructed variant behaves the same.
        let declared: Vec<String> = types.iter().filter_map(|t| mime_essence(t)).collect();
        let essence = mime_essence(kind);
        if !essence.is_some_and(|e| declared.contains(&e)) {
            push(
                issues,
                path,
                "invalid_file_type",
                &[("types", json!(declared))],
            );
            ok = false;
        }
    }
    ok.then(|| value.clone())
}
