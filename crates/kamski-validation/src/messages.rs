use crate::{Map, Value};

/// Every validation issue code with a catalog message (spec V-03), in the
/// order the specification lists them. i18n overrides key on these codes.
pub const VALIDATION_MESSAGE_CODES: [&str; 30] = [
    "array_too_long",
    "array_too_short",
    "file_too_large",
    "invalid_date",
    "invalid_email",
    "invalid_event_name",
    "invalid_file_type",
    "invalid_form_data",
    "invalid_id",
    "invalid_json",
    "invalid_retry",
    "no_union_match",
    "not_a_boolean",
    "not_a_file",
    "not_a_literal",
    "not_a_number",
    "not_a_reference",
    "not_a_string",
    "not_an_array",
    "not_an_event",
    "not_an_integer",
    "not_an_object",
    "not_null",
    "pattern_mismatch",
    "required",
    "string_too_long",
    "string_too_short",
    "too_big",
    "too_small",
    "undeclared_event",
];

/// The message template for `code`, with `{name}` placeholders, or `None`
/// for a code outside the catalog. Templates carry no trailing period.
pub fn message_template(code: &str) -> Option<&'static str> {
    Some(match code {
        "array_too_long" => "{field} must contain at most {maxLength} items",
        "array_too_short" => "{field} must contain at least {minLength} items",
        "file_too_large" => "{field} must be a file of at most {maxSize} bytes",
        "invalid_date" => "{field} must be a calendar date in YYYY-MM-DD form",
        "invalid_email" => "{field} must be an email address",
        "invalid_event_name" => "{field} must be a valid event name",
        "invalid_file_type" => "{field} must be a file of one of these types: {types}",
        "invalid_form_data" => "{field} must be valid form data",
        "invalid_id" => "{field} must be a valid event id",
        "invalid_json" => "{field} must be valid JSON",
        "invalid_retry" => "{field} must be a non-negative integer",
        "no_union_match" => "{field} does not match any of the allowed formats",
        "not_a_boolean" => "{field} must be a boolean",
        "not_a_file" => "{field} must be a file",
        "not_a_literal" => "{field} must be {expected}",
        "not_a_number" => "{field} must be a number",
        "not_a_reference" => "{field} must be the id of an entry in the {collection} collection",
        "not_a_string" => "{field} must be a string",
        "not_an_array" => "{field} must be an array",
        "not_an_event" => "{field} must be an event",
        "not_an_integer" => "{field} must be an integer",
        "not_an_object" => "{field} must be an object",
        "not_null" => "{field} must be null",
        "pattern_mismatch" => "{field} does not match the required format",
        "required" => "{field} is required",
        "string_too_long" => "{field} must be at most {maxLength} characters long",
        "string_too_short" => "{field} must be at least {minLength} characters long",
        "too_big" => "{field} must be at most {max}",
        "too_small" => "{field} must be at least {min}",
        "undeclared_event" => "\"{event}\" is not a declared event",
        _ => return None,
    })
}

/// Render the catalog message for `code`, substituting `{name}`
/// placeholders from `params`. A placeholder with no matching param is
/// left in place; extra params are ignored. Returns `None` for a code
/// outside the catalog.
///
/// Param rendering: strings verbatim, arrays joined with `, ` (each
/// element rendered the same way), everything else as JSON.
pub fn validation_message(code: &str, params: &Map<String, Value>) -> Option<String> {
    let template = message_template(code)?;
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        let Some(close) = after.find('}') else {
            out.push_str(&rest[open..]);
            return Some(out);
        };
        let name = &after[..close];
        if !name.is_empty()
            && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
            && let Some(value) = params.get(name)
        {
            out.push_str(&render_param(value));
        } else {
            out.push_str(&rest[open..=open + 1 + close]);
        }
        rest = &after[close + 1..];
    }
    out.push_str(rest);
    Some(out)
}

fn render_param(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Array(items) => items
            .iter()
            .map(render_param)
            .collect::<Vec<_>>()
            .join(", "),
        other => other.to_string(),
    }
}
