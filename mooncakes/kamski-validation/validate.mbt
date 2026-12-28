///|
/// Validation (SPEC V-01): input JSON value to validated JSON value
/// (unknown object keys stripped, missing optional keys dropped,
/// coerce converted) or an issue list in declaration/index order,
/// capped at 100 issues. No implicit conversion: the string "1" is
/// not a number.
const MAX_ISSUES : Int32 = 100

///|
fn field_name(path : Array[PathSegment]) -> String {
  let mut name = "value"
  for segment in path {
    if segment is Field(field) {
      name = field
    }
  }
  name
}

///|
fn push_issue(
  issues : Array[Issue],
  path : Array[PathSegment],
  code : String,
  extra : Array[(String, @json.Json)],
) -> Unit {
  if issues.length() >= MAX_ISSUES {
    return
  }
  let params : Array[(String, @json.Json)] = [
    ("field", @json.Json::string(field_name(path))),
  ]
  for pair in extra {
    params.push(pair)
  }
  let message = validation_message(code, params).unwrap_or(code)
  issues.push({ path: path.copy(), code, message, params, })
}

///|
fn json_equal(a : @json.Json, b : @json.Json) -> Bool {
  a == b
}

///|
fn check_number_value(
  c : NumberConstraints,
  value : Double,
  path : Array[PathSegment],
  issues : Array[Issue],
) -> Bool {
  let before = issues.length()
  if c.int && value != value.trunc() {
    push_issue(issues, path, "not_an_integer", [])
  }
  if c.min is Some(min) && value < min {
    push_issue(issues, path, "too_small", [("min", @json.Json::number(min))])
  }
  if c.max is Some(max) && value > max {
    push_issue(issues, path, "too_big", [("max", @json.Json::number(max))])
  }
  issues.length() == before
}

///|
fn validate_file(
  c : FileConstraints,
  value : @json.Json,
  path : Array[PathSegment],
  issues : Array[Issue],
) -> @json.Json? {
  let name = json_field(value, "name")
  let mime = json_field(value, "type")
  let size = json_field(value, "size")
  let shape_ok = match (name, mime, size) {
    (
      Some(@json.Json::String(_)),
      Some(@json.Json::String(_)),
      Some(@json.Json::Number(n, ..)),
    ) => finite(n) && n >= 0.0 && n == n.trunc()
    _ => false
  }
  if !shape_ok {
    push_issue(issues, path, "not_a_file", [])
    return None
  }
  let before = issues.length()
  if size is Some(@json.Json::Number(n, ..)) &&
    c.max_size is Some(max_size) &&
    n > max_size.to_double() {
    push_issue(issues, path, "file_too_large", [
      ("maxSize", @json.Json::number(max_size.to_double())),
    ])
  }
  if mime is Some(@json.Json::String(declared)) && !c.types.is_empty() {
    let essence = mime_essence(declared)
    let accepted = match essence {
      Some(e) => c.types.contains(e)
      None => false
    }
    if !accepted {
      push_issue(issues, path, "invalid_file_type", [
        (
          "types",
          @json.Json::array(c.types.map(fn(s) { @json.Json::string(s) })),
        ),
      ])
    }
  }
  if issues.length() == before {
    // Extra keys (transport payload) pass through untouched (V-01a).
    Some(clone_json(value))
  } else {
    None
  }
}

///|
fn validate_into(
  schema : Schema,
  value : @json.Json,
  path : Array[PathSegment],
  issues : Array[Issue],
) -> @json.Json? {
  match schema {
    Schema::String(c) =>
      match value {
        @json.Json::String(text) => {
          let before = issues.length()
          let length = scalar_length(text)
          if c.min_length is Some(min) && length < min {
            push_issue(issues, path, "string_too_short", [
              ("minLength", @json.Json::number(min.to_double())),
            ])
          }
          if c.max_length is Some(max) && length > max {
            push_issue(issues, path, "string_too_long", [
              ("maxLength", @json.Json::number(max.to_double())),
            ])
          }
          if c.pattern is Some(pattern) && !pattern_matches(pattern, text) {
            push_issue(issues, path, "pattern_mismatch", [
              ("pattern", @json.Json::string(pattern)),
            ])
          }
          if issues.length() == before {
            Some(value)
          } else {
            None
          }
        }
        _ => {
          push_issue(issues, path, "not_a_string", [])
          None
        }
      }
    Schema::Number(c) =>
      match value {
        @json.Json::Number(n, ..) =>
          if !finite(n) {
            push_issue(issues, path, "not_a_number", [])
            None
          } else if check_number_value(c, n, path, issues) {
            Some(@json.Json::number(n))
          } else {
            None
          }
        _ => {
          push_issue(issues, path, "not_a_number", [])
          None
        }
      }
    Schema::Boolean =>
      match value {
        @json.Json::True | @json.Json::False => Some(value)
        _ => {
          push_issue(issues, path, "not_a_boolean", [])
          None
        }
      }
    Schema::Null =>
      match value {
        @json.Json::Null => Some(value)
        _ => {
          push_issue(issues, path, "not_null", [])
          None
        }
      }
    Schema::Literal(expected) =>
      if json_equal(value, expected) {
        Some(clone_json(expected))
      } else {
        push_issue(issues, path, "not_a_literal", [
          ("expected", clone_json(expected)),
        ])
        None
      }
    Schema::Array(inner, c) =>
      match value {
        @json.Json::Array(items) => {
          let before = issues.length()
          if c.min_items is Some(min) && items.length() < min {
            push_issue(issues, path, "array_too_short", [
              ("minItems", @json.Json::number(min.to_double())),
            ])
          }
          if c.max_items is Some(max) && items.length() > max {
            push_issue(issues, path, "array_too_long", [
              ("maxItems", @json.Json::number(max.to_double())),
            ])
          }
          let out : Array[@json.Json] = []
          for i, item in items {
            let item_path = path.copy()
            item_path.push(Index(i))
            match validate_into(inner, item, item_path, issues) {
              Some(valid) => out.push(valid)
              None => out.push(@json.Json::null())
            }
          }
          if issues.length() == before {
            Some(@json.Json::array(out))
          } else {
            None
          }
        }
        _ => {
          push_issue(issues, path, "not_an_array", [])
          None
        }
      }
    Schema::Object(fields) =>
      match value {
        @json.Json::Object(_) => {
          let before = issues.length()
          let out : Map[String, @json.Json] = Map([])
          for (name, field_schema) in fields {
            let field_path = path.copy()
            field_path.push(Field(name))
            match json_field(value, name) {
              None =>
                if !field_schema.is_optional() {
                  push_issue(issues, field_path, "required", [])
                }
              Some(field_value) =>
                match
                  validate_into(field_schema, field_value, field_path, issues) {
                  Some(valid) => out[name] = valid
                  None => ()
                }
            }
          }
          if issues.length() == before {
            Some(@json.Json::object(out))
          } else {
            None
          }
        }
        _ => {
          push_issue(issues, path, "not_an_object", [])
          None
        }
      }
    Schema::Optional(inner) => validate_into(inner, value, path, issues)
    Schema::Union(branches) => {
      for branch in branches {
        let trial : Array[Issue] = []
        match validate_into(branch, value, path, trial) {
          Some(valid) => return Some(valid)
          None => ()
        }
      }
      push_issue(issues, path, "no_union_match", [])
      None
    }
    Schema::CoerceNumber(c) =>
      match value {
        @json.Json::String(text) =>
          match parse_coerce_number(text) {
            None => {
              push_issue(issues, path, "not_a_number", [])
              None
            }
            Some(n) =>
              if check_number_value(c, n, path, issues) {
                Some(@json.Json::number(n))
              } else {
                None
              }
          }
        _ => {
          push_issue(issues, path, "not_a_string", [])
          None
        }
      }
    Schema::CoerceBoolean =>
      match value {
        @json.Json::String(text) =>
          match parse_coerce_boolean(text) {
            Some(flag) => Some(@json.Json::boolean(flag))
            None => {
              push_issue(issues, path, "not_a_boolean", [])
              None
            }
          }
        _ => {
          push_issue(issues, path, "not_a_string", [])
          None
        }
      }
    Schema::Email =>
      match value {
        @json.Json::String(text) =>
          if is_valid_email(text) {
            Some(value)
          } else {
            push_issue(issues, path, "invalid_email", [])
            None
          }
        _ => {
          push_issue(issues, path, "not_a_string", [])
          None
        }
      }
    Schema::Date =>
      match value {
        @json.Json::String(text) =>
          if is_valid_date(text) {
            Some(value)
          } else {
            push_issue(issues, path, "invalid_date", [])
            None
          }
        _ => {
          push_issue(issues, path, "not_a_string", [])
          None
        }
      }
    Schema::File(c) => validate_file(c, value, path, issues)
    Schema::Reference(collection) =>
      match value {
        @json.Json::String(id) if !id.is_empty() => Some(value)
        _ => {
          push_issue(issues, path, "not_a_reference", [
            ("collection", @json.Json::string(collection)),
          ])
          None
        }
      }
    Schema::Undescribed(inner) => validate_into(inner, value, path, issues)
    Schema::Custom(run) =>
      match run(clone_json(value)) {
        Ok(valid) => Some(valid)
        Err(custom_issues) => {
          for issue in custom_issues {
            if issues.length() < MAX_ISSUES {
              let full_path = path.copy()
              for segment in issue.path {
                full_path.push(segment)
              }
              issues.push({
                path: full_path,
                code: issue.code,
                message: issue.message,
                params: issue.params.copy(),
              })
            }
          }
          None
        }
      }
  }
}

///|
/// Validates `value` against the schema (SPEC V-01).
pub fn Schema::validate(
  self : Schema,
  value : @json.Json,
) -> Result[@json.Json, Array[Issue]] {
  let issues : Array[Issue] = []
  match validate_into(self, value, [], issues) {
    Some(valid) => Ok(valid)
    None => Err(issues)
  }
}
