//! Schema description -> TypeScript type rendering for the
//! generated client. Coerce schemas type as their converted value
//! (the client sends typed values and serializes them); a file is
//! the browser `File`; optional object fields become `field?: T`.

use crate::client_meta::ResponseHeaderMeta;
use kamski_core::Value;
use kamski_validation::Schema;

/// TypeScript type for a schema, via its description. Coerce schemas
/// type as their converted value (the client sends typed values and
/// serializes them); a file is the browser `File`.
pub(crate) fn ts_type(schema: &Schema) -> String {
    let description = schema
        .description()
        .expect("validate_meta refused undescribed schemas");
    ts_type_of(&description)
}

fn ts_type_of(description: &Value) -> String {
    match description
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("")
    {
        "string" | "reference" => "string".to_string(),
        "number" | "coerce-number" => "number".to_string(),
        "boolean" | "coerce-boolean" => "boolean".to_string(),
        "null" => "null".to_string(),
        "file" => "File".to_string(),
        "literal" => serde_json::to_string(description.get("value").unwrap_or(&Value::Null))
            .expect("a JSON value always serializes"),
        "array" => {
            let inner = ts_type_of(description.get("items").unwrap_or(&Value::Null));
            if inner.contains('|') {
                format!("({inner})[]")
            } else {
                format!("{inner}[]")
            }
        }
        "optional" => {
            let inner = ts_type_of(description.get("inner").unwrap_or(&Value::Null));
            format!("{inner} | undefined")
        }
        "union" => description
            .get("branches")
            .and_then(Value::as_array)
            .map(|branches| {
                branches
                    .iter()
                    .map(ts_type_of)
                    .collect::<Vec<_>>()
                    .join(" | ")
            })
            .unwrap_or_else(|| "never".to_string()),
        "object" => {
            let fields = description
                .get("fields")
                .and_then(Value::as_object)
                .map(|fields| {
                    fields
                        .iter()
                        .map(|(name, field)| {
                            let (inner, required) = unwrap_optional(field);
                            let optional = if required { "" } else { "?" };
                            format!("{}: {}", property_name(name, optional), ts_type_of(inner))
                        })
                        .collect::<Vec<_>>()
                        .join("; ")
                })
                .unwrap_or_default();
            if fields.is_empty() {
                "Record<string, never>".to_string()
            } else {
                format!("{{ {fields} }}")
            }
        }
        _ => "unknown".to_string(),
    }
}

fn unwrap_optional(description: &Value) -> (&Value, bool) {
    let mut current = description;
    let mut required = true;
    while current.get("kind").and_then(Value::as_str) == Some("optional") {
        required = false;
        match current.get("inner") {
            Some(inner) => current = inner,
            None => break,
        }
    }
    (current, required)
}

pub(crate) fn property_name(name: &str, optional: &str) -> String {
    let identifier = !name.is_empty()
        && name
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$');
    if identifier {
        format!("{name}{optional}")
    } else {
        format!(
            "{}{optional}",
            serde_json::to_string(name).expect("serializes")
        )
    }
}

/// `{ etag: string; "x-total": string | undefined }` for declared
/// response headers; required headers are plain `string`.
pub(crate) fn headers_type(headers: &[ResponseHeaderMeta]) -> String {
    if headers.is_empty() {
        return "Record<string, never>".to_string();
    }
    let fields = headers
        .iter()
        .map(|header| {
            let value = if header.required {
                "string"
            } else {
                "string | undefined"
            };
            format!("{}: {value}", property_name(&header.name, ""))
        })
        .collect::<Vec<_>>()
        .join("; ");
    format!("{{ {fields} }}")
}
