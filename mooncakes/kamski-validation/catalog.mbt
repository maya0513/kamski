///|
/// The issue-code message catalog (SPEC V-03). Codes are stable
/// identifiers; templates carry `{placeholder}` slots and never end
/// with a period. The pattern dialect is JavaScript RegExp (V-06).
let catalog_data : Array[(String, String)] = [
  ("array_too_long", "{field} must contain at most {maxLength} items"),
  ("array_too_short", "{field} must contain at least {minLength} items"),
  ("file_too_large", "{field} must be a file of at most {maxSize} bytes"),
  ("invalid_date", "{field} must be a calendar date in YYYY-MM-DD form"),
  ("invalid_email", "{field} must be an email address"),
  ("invalid_event_name", "{field} must be a valid event name"),
  ("invalid_file_type", "{field} must be a file of one of these types: {types}"),
  ("invalid_form_data", "{field} must be valid form data"),
  ("invalid_id", "{field} must be a valid event id"),
  ("invalid_json", "{field} must be valid JSON"),
  ("invalid_retry", "{field} must be a non-negative integer"),
  ("no_union_match", "{field} does not match any of the allowed formats"),
  ("not_a_boolean", "{field} must be a boolean"),
  ("not_a_file", "{field} must be a file"),
  ("not_a_literal", "{field} must be {expected}"),
  ("not_a_number", "{field} must be a number"),
  (
    "not_a_reference", "{field} must be the id of an entry in the {collection} collection",
  ),
  ("not_a_string", "{field} must be a string"),
  ("not_an_array", "{field} must be an array"),
  ("not_an_event", "{field} must be an event"),
  ("not_an_integer", "{field} must be an integer"),
  ("not_an_object", "{field} must be an object"),
  ("not_null", "{field} must be null"),
  ("pattern_mismatch", "{field} does not match the required format"),
  ("required", "{field} is required"),
  ("string_too_long", "{field} must be at most {maxLength} characters long"),
  ("string_too_short", "{field} must be at least {minLength} characters long"),
  ("too_big", "{field} must be at most {max}"),
  ("too_small", "{field} must be at least {min}"),
  ("undeclared_event", "\"{event}\" is not a declared event"),
]

///|
/// All 30 stable issue codes, in catalog order.
pub fn issue_codes() -> Array[String] {
  catalog_data.map(fn(entry) { entry.0 })
}

///|
/// The raw template for a code, or None for an unknown code.
pub fn message_template(code : String) -> String? {
  for (known, template) in catalog_data {
    if known == code {
      return Some(template)
    }
  }
  None
}

///|
fn render_param(value : @json.Json) -> String {
  match value {
    @json.Json::String(text) => text
    @json.Json::Array(items) => items.map(render_param).join(", ")
    other => other.stringify()
  }
}

///|
/// Renders the catalog message for `code` with `params`. A placeholder
/// with no matching param stays literal; extra params are ignored.
/// Returns None for an unknown code so a typo cannot fabricate a
/// plausible message (SPEC V-03).
pub fn validation_message(
  code : String,
  params : Array[(String, @json.Json)],
) -> String? {
  guard message_template(code) is Some(template) else { return None }
  let mut out = ""
  let mut rest = template
  while true {
    match rest.find("{") {
      None => {
        out += rest
        break
      }
      Some(open) => {
        out += rest[0:open].to_owned()
        let after = rest[open + 1:].to_owned()
        match after.find("}") {
          None => {
            out += rest[open:].to_owned()
            break
          }
          Some(close) => {
            let name = after[0:close].to_owned()
            let mut rendered : String? = None
            for (key, value) in params {
              if key == name {
                rendered = Some(render_param(value))
              }
            }
            out += rendered.unwrap_or("{" + name + "}")
            rest = after[close + 1:].to_owned()
          }
        }
      }
    }
  }
  Some(out)
}
