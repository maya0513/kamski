//! Frontmatter splitting and the YAML-to-`Value` conversion contract.
//!
//! This crate does not parse YAML and takes no parser dependency. The
//! embedding layer splits the source with [`split_frontmatter`], parses
//! the YAML block with a parser of its choice into a `serde_json::Value`,
//! and passes it through [`normalize_frontmatter`] before building an
//! entry. The conversion rules the parser adapter must follow are fixed
//! here so every embedding layer agrees:
//!
//! - The document is a mapping with string keys. Non-string keys and
//!   duplicate keys are rejected by the adapter (they cannot be detected
//!   after conversion to `Value`).
//! - Anchors, aliases and merge keys are resolved by the parser; the
//!   value handed over is plain data with no shared structure.
//! - Plain scalars type by [`parse_yaml_scalar`]: YAML 1.2 core-schema
//!   null/boolean/integer/float only. `yes`/`no`/`on`/`off` are strings,
//!   and timestamps/dates stay strings (a `date` schema field validates
//!   the string form; nothing is converted to a date value).
//! - Non-finite floats (`.inf`, `.nan`) have no JSON form and are
//!   rejected by the adapter rather than silently becoming strings.
//! - An empty frontmatter block is an empty mapping.

use crate::error::{ContentError, Result};
use serde_json::{Map, Value};

/// The two halves of a markdown source file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Split<'a> {
    /// The YAML block between the `---` fences, without the fences.
    /// `None` when the source has no frontmatter.
    pub frontmatter: Option<&'a str>,
    pub body: &'a str,
}

/// Split a leading `---` frontmatter block from the markdown body.
///
/// The opening fence must be the first line (a UTF-8 BOM is tolerated);
/// the closing fence is a line containing only `---` or `...`. A source
/// that opens a block but never closes it is an error, never silently
/// treated as body — the author meant frontmatter. Fences may have
/// trailing spaces; CRLF line endings are accepted.
pub fn split_frontmatter(source: &str) -> Result<Split<'_>> {
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    let Some(rest) = strip_fence_line(source) else {
        return Ok(Split {
            frontmatter: None,
            body: source,
        });
    };
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        let trimmed = line.trim_end_matches(['\n', '\r']);
        if trimmed.trim_end() == "---" || trimmed.trim_end() == "..." {
            return Ok(Split {
                frontmatter: Some(&rest[..offset]),
                body: &rest[offset + line.len()..],
            });
        }
        offset += line.len();
    }
    Err(ContentError::content(
        "frontmatter opens with '---' but never closes; add a closing '---' \
         line after the YAML block, or remove the opening fence if this is \
         plain markdown",
    ))
}

/// If `source` starts with a `---` fence line, return what follows it.
fn strip_fence_line(source: &str) -> Option<&str> {
    let (first, rest) = match source.split_once('\n') {
        Some((first, rest)) => (first, rest),
        None => (source, ""),
    };
    if first.trim_end_matches('\r').trim_end() == "---" {
        Some(rest)
    } else {
        None
    }
}

/// Check a parser-produced frontmatter value against the contract above:
/// `Null` (empty block) becomes an empty mapping, a mapping passes
/// through, anything else is rejected naming the fix.
pub fn normalize_frontmatter(value: Value) -> Result<Value> {
    match value {
        Value::Null => Ok(Value::Object(Map::new())),
        Value::Object(_) => Ok(value),
        other => Err(ContentError::content(format!(
            "frontmatter must be a YAML mapping of field names to values, \
             got {}; write it as 'key: value' lines between the '---' fences",
            json_kind(&other)
        ))),
    }
}

fn json_kind(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "a boolean",
        Value::Number(_) => "a number",
        Value::String(_) => "a string",
        Value::Array(_) => "a list",
        Value::Object(_) => "a mapping",
    }
}

/// Type one YAML plain scalar by the fixed conversion rules: YAML 1.2
/// core schema. Quoted scalars are always strings and never reach this
/// function. `.inf`/`.nan` are an error (no JSON form), and dates such
/// as `2026-12-28` stay strings.
pub fn parse_yaml_scalar(text: &str) -> Result<Value> {
    let scalar = text.trim();
    match scalar {
        "" | "~" | "null" | "Null" | "NULL" => return Ok(Value::Null),
        "true" | "True" | "TRUE" => return Ok(Value::Bool(true)),
        "false" | "False" | "FALSE" => return Ok(Value::Bool(false)),
        ".inf" | ".Inf" | ".INF" | "-.inf" | "-.Inf" | "-.INF" | ".nan" | ".Nan" | ".NAN" => {
            return Err(ContentError::content(format!(
                "frontmatter scalar {scalar:?} is a non-finite number, which has no \
                 JSON form; quote it to keep it a string or write a finite number"
            )));
        }
        _ => {}
    }
    if let Some(int) = parse_yaml_int(scalar) {
        return Ok(Value::Number(int.into()));
    }
    if is_yaml_float(scalar)
        && let Ok(float) = scalar.replace('_', "").parse::<f64>()
        && let Some(number) = serde_json::Number::from_f64(float)
    {
        return Ok(Value::Number(number));
    }
    Ok(Value::String(scalar.to_string()))
}

fn parse_yaml_int(scalar: &str) -> Option<i64> {
    let (sign, digits) = match scalar.strip_prefix('-') {
        Some(rest) => (-1i64, rest),
        None => (1i64, scalar.strip_prefix('+').unwrap_or(scalar)),
    };
    let cleaned: String = digits.chars().filter(|c| *c != '_').collect();
    let value = if let Some(hex) = cleaned.strip_prefix("0x") {
        i64::from_str_radix(hex, 16).ok()?
    } else if let Some(oct) = cleaned.strip_prefix("0o") {
        i64::from_str_radix(oct, 8).ok()?
    } else {
        if cleaned.is_empty() || !cleaned.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        // A leading zero stays decimal in YAML 1.2 ("012" is twelve).
        cleaned.parse::<i64>().ok()?
    };
    Some(sign * value)
}

/// Core-schema float shape: digits with a fraction and/or exponent.
/// Plain integers were handled earlier; `1.` and `.5` are floats,
/// a bare `.` or `1e` is a string.
fn is_yaml_float(scalar: &str) -> bool {
    let body = scalar
        .strip_prefix(['-', '+'])
        .unwrap_or(scalar)
        .replace('_', "");
    let (mantissa, exponent) = match body.split_once(['e', 'E']) {
        Some((mantissa, exponent)) => (mantissa, Some(exponent)),
        None => (body.as_str(), None),
    };
    if let Some(exponent) = exponent {
        let exponent = exponent.strip_prefix(['-', '+']).unwrap_or(exponent);
        if exponent.is_empty() || !exponent.chars().all(|c| c.is_ascii_digit()) {
            return false;
        }
    }
    match mantissa.split_once('.') {
        Some((whole, fraction)) => {
            let whole_ok = whole.chars().all(|c| c.is_ascii_digit());
            let fraction_ok = fraction.chars().all(|c| c.is_ascii_digit());
            whole_ok && fraction_ok && !(whole.is_empty() && fraction.is_empty())
        }
        None => {
            exponent.is_some()
                && mantissa.chars().all(|c| c.is_ascii_digit())
                && !mantissa.is_empty()
        }
    }
}
