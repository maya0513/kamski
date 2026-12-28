//! Props/payload serializer (spec F-09, Q-19 reinterpretation).
//!
//! The wire form is a JSON value plus a minimal tagged extension.
//! Cycles and shared references are dropped: a `serde_json::Value`
//! cannot hold them, so they are unrepresentable rather than rejected
//! at runtime. The tagged forms are `date` (an ISO string) and
//! `bigint` (a decimal string), written as
//! `{"$kamski":"date","value":"..."}` at the top level only. A plain
//! object that itself contains the `$kamski` key is escaped as
//! `{"$kamski":"object","value":{...}}` at any depth, so plain data
//! round-trips unchanged and `__proto__` stays an ordinary key.
//!
//! Nesting is capped at [`MAX_SERIALIZE_DEPTH`] container levels on
//! both encode and decode; exactly the cap is accepted.
//!
//! Encoded text is safe to embed in a `<script>` element: `<`, `>`,
//! `&`, U+2028, and U+2029 are written as `\uXXXX` escapes. Those
//! characters can only occur inside JSON strings, so the replacement
//! cannot corrupt the JSON structure, and `</script>` can never appear.

use serde_json::{Map, Value};
use std::fmt;

pub const MAX_SERIALIZE_DEPTH: usize = 64;

const TAG_KEY: &str = "$kamski";
const VALUE_KEY: &str = "value";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SerializeError(pub String);

impl fmt::Display for SerializeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for SerializeError {}

fn error(message: String) -> SerializeError {
    SerializeError(message)
}

/// The result of decoding: plain JSON, or one tagged extension value.
#[derive(Clone, Debug, PartialEq)]
pub enum Decoded {
    Json(Value),
    Tagged { tag: String, value: Value },
}

fn container_depth(value: &Value) -> usize {
    match value {
        Value::Array(items) => 1 + items.iter().map(container_depth).max().unwrap_or(0),
        Value::Object(map) => 1 + map.values().map(container_depth).max().unwrap_or(0),
        _ => 0,
    }
}

fn check_depth(value: &Value, direction: &str) -> Result<(), SerializeError> {
    let depth = container_depth(value);
    if depth > MAX_SERIALIZE_DEPTH {
        return Err(error(format!(
            "{direction} props nested {depth} container levels deep; the \
             limit is {MAX_SERIALIZE_DEPTH}. Flatten the props value"
        )));
    }
    Ok(())
}

/// Wrap plain objects carrying the reserved key so decode can tell
/// them apart from tagged forms.
fn escape_reserved(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(escape_reserved).collect()),
        Value::Object(map) => {
            let inner: Map<String, Value> = map
                .iter()
                .map(|(key, value)| (key.clone(), escape_reserved(value)))
                .collect();
            if inner.contains_key(TAG_KEY) {
                let mut wrapper = Map::new();
                wrapper.insert(TAG_KEY.to_string(), Value::String("object".to_string()));
                wrapper.insert(VALUE_KEY.to_string(), Value::Object(inner));
                Value::Object(wrapper)
            } else {
                Value::Object(inner)
            }
        }
        other => other.clone(),
    }
}

fn unescape_reserved(value: Value) -> Result<Value, SerializeError> {
    match value {
        Value::Array(items) => items
            .into_iter()
            .map(unescape_reserved)
            .collect::<Result<Vec<_>, _>>()
            .map(Value::Array),
        Value::Object(map) => {
            if let Some(tag) = map.get(TAG_KEY) {
                let tag = tag.as_str().unwrap_or_default();
                if tag == "object" && map.len() == 2 {
                    return match map.get(VALUE_KEY) {
                        Some(Value::Object(inner)) => inner
                            .iter()
                            .map(|(key, value)| {
                                unescape_reserved(value.clone()).map(|value| (key.clone(), value))
                            })
                            .collect::<Result<Map<_, _>, _>>()
                            .map(Value::Object),
                        _ => Err(error(
                            "tagged \"object\" form must wrap a plain object".to_string(),
                        )),
                    };
                }
                return Err(error(format!(
                    "tagged form {tag:?} is not allowed nested inside props; \
                     tagged values exist only at the top level"
                )));
            }
            map.into_iter()
                .map(|(key, value)| unescape_reserved(value).map(|value| (key, value)))
                .collect::<Result<Map<_, _>, _>>()
                .map(Value::Object)
        }
        other => Ok(other),
    }
}

fn escape_for_script(json: &str) -> String {
    let mut out = String::with_capacity(json.len());
    for c in json.chars() {
        match c {
            '<' => out.push_str("\\u003c"),
            '>' => out.push_str("\\u003e"),
            '&' => out.push_str("\\u0026"),
            '\u{2028}' => out.push_str("\\u2028"),
            '\u{2029}' => out.push_str("\\u2029"),
            _ => out.push(c),
        }
    }
    out
}

fn to_script_json(value: &Value) -> String {
    escape_for_script(&serde_json::to_string(value).expect("a JSON value always serializes"))
}

/// Encode a plain JSON props value for embedding in a script element.
pub fn encode_value(value: &Value) -> Result<String, SerializeError> {
    check_depth(value, "cannot encode")?;
    let escaped = escape_reserved(value);
    // Escaping a reserved key adds a wrapper level; the encoded form
    // must still fit the depth cap so decode accepts it.
    check_depth(&escaped, "cannot encode")?;
    Ok(to_script_json(&escaped))
}

fn validate_tagged(tag: &str, value: &Value) -> Result<(), SerializeError> {
    match tag {
        "date" => match value.as_str() {
            Some(text) if !text.is_empty() && !text.chars().any(char::is_control) => Ok(()),
            _ => Err(error(
                "tagged \"date\" value must be a non-empty ISO date-time string".to_string(),
            )),
        },
        "bigint" => match value.as_str() {
            Some(text)
                if !text.is_empty()
                    && text
                        .strip_prefix('-')
                        .unwrap_or(text)
                        .chars()
                        .all(|c| c.is_ascii_digit())
                    && !text.strip_prefix('-').unwrap_or(text).is_empty() =>
            {
                Ok(())
            }
            _ => Err(error(
                "tagged \"bigint\" value must be a decimal integer string".to_string(),
            )),
        },
        other => Err(error(format!(
            "unknown serializer tag {other:?}; the tagged forms are \"date\" and \"bigint\""
        ))),
    }
}

/// Encode one tagged extension value (`date` or `bigint`).
pub fn encode_tagged(tag: &str, value: &Value) -> Result<String, SerializeError> {
    validate_tagged(tag, value)?;
    let mut wrapper = Map::new();
    wrapper.insert(TAG_KEY.to_string(), Value::String(tag.to_string()));
    wrapper.insert(VALUE_KEY.to_string(), value.clone());
    Ok(to_script_json(&Value::Object(wrapper)))
}

/// Decode text produced by [`encode_value`] or [`encode_tagged`].
/// Unknown tags, malformed tagged forms, and over-deep values are
/// rejected rather than guessed at.
pub fn decode_props(text: &str) -> Result<Decoded, SerializeError> {
    let value: Value = serde_json::from_str(text)
        .map_err(|e| error(format!("props payload is not valid JSON: {e}")))?;
    check_depth(&value, "cannot decode")?;
    if let Value::Object(map) = &value
        && let Some(tag) = map.get(TAG_KEY).and_then(Value::as_str)
        && tag != "object"
    {
        if map.len() != 2 || !map.contains_key(VALUE_KEY) {
            return Err(error(format!(
                "tagged form {tag:?} must have exactly the \"$kamski\" and \"value\" keys"
            )));
        }
        let inner = map[VALUE_KEY].clone();
        validate_tagged(tag, &inner)?;
        return Ok(Decoded::Tagged {
            tag: tag.to_string(),
            value: inner,
        });
    }
    Ok(Decoded::Json(unescape_reserved(value)?))
}
