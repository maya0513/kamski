///|
/// Schemas are immutable values (SPEC V-01, X-03). Constructors copy
/// every array and JSON value they are given, so later mutation of a
/// declaration input cannot change the schema. Constraint mistakes
/// are declaration errors, never silently ignored (V-10).
pub struct StringConstraints {
  min_length : Int32?
  max_length : Int32?
  pattern : String?
}

///|
pub struct NumberConstraints {
  min : Double?
  max : Double?
  int : Bool
}

///|
pub struct ArrayConstraints {
  min_items : Int32?
  max_items : Int32?
}

///|
pub struct FileConstraints {
  max_size : Int64?
  types : Array[String]
}

///|
/// The schema value. Constructors are the only way in from outside
/// this package; `description()` is the introspection surface (V-02).
pub enum Schema {
  String(StringConstraints)
  Number(NumberConstraints)
  Boolean
  Null
  Literal(@json.Json)
  Array(Schema, ArrayConstraints)
  Object(Array[(String, Schema)])
  Optional(Schema)
  Union(Array[Schema])
  CoerceNumber(NumberConstraints)
  CoerceBoolean
  Email
  Date
  File(FileConstraints)
  Reference(String)
  Undescribed(Schema)
  Custom((@json.Json) -> Result[@json.Json, Array[Issue]])
}

///|
/// A bundle of constraints for `Schema::constrain`. Setting a field
/// that does not belong to the schema kind is a declaration error
/// (SPEC V-10, VV-10); nothing is silently dropped.
#derive(Default)
pub(all) struct Constraints {
  min : Double?
  max : Double?
  int : Bool
  min_length : Int32?
  max_length : Int32?
  pattern : String?
  min_items : Int32?
  max_items : Int32?
  max_size : Int64?
  types : Array[String]?
}

///|
fn decl_error(
  kind : String,
  location : String,
  cause : String,
  fix : String,
) -> DeclarationError {
  DeclarationError::new(kind~, location~, cause~, fix~)
}

///|
fn finite(value : Double) -> Bool {
  value == value && value != 1.0 / 0.0 && value != -1.0 / 0.0
}

///|
fn check_number_constraints(
  location : String,
  c : NumberConstraints,
) -> Result[Unit, DeclarationError] {
  if c.min is Some(min) && !finite(min) {
    return Err(
      decl_error(
        "invalid_constraint", location, "min must be a finite number", "declare a finite min bound",
      ),
    )
  }
  if c.max is Some(max) && !finite(max) {
    return Err(
      decl_error(
        "invalid_constraint", location, "max must be a finite number", "declare a finite max bound",
      ),
    )
  }
  if c.min is Some(min) && c.max is Some(max) && min > max {
    return Err(
      decl_error(
        "invalid_constraint",
        location,
        "min \{min} is greater than max \{max}",
        "declare min <= max",
      ),
    )
  }
  Ok(())
}

///|
fn check_string_constraints(
  location : String,
  c : StringConstraints,
) -> Result[Unit, DeclarationError] {
  if c.min_length is Some(n) && n < 0 {
    return Err(
      decl_error(
        "invalid_constraint", location, "minLength must not be negative", "declare minLength >= 0",
      ),
    )
  }
  if c.max_length is Some(n) && n < 0 {
    return Err(
      decl_error(
        "invalid_constraint", location, "maxLength must not be negative", "declare maxLength >= 0",
      ),
    )
  }
  if c.min_length is Some(lo) && c.max_length is Some(hi) && lo > hi {
    return Err(
      decl_error(
        "invalid_constraint",
        location,
        "minLength \{lo} is greater than maxLength \{hi}",
        "declare minLength <= maxLength",
      ),
    )
  }
  if c.pattern is Some(pattern) && !pattern_valid(pattern) {
    return Err(
      decl_error(
        "invalid_pattern",
        location,
        "pattern \{pattern} is not a valid JavaScript RegExp",
        "fix the pattern syntax",
      ),
    )
  }
  Ok(())
}

///|
fn check_array_constraints(
  location : String,
  c : ArrayConstraints,
) -> Result[Unit, DeclarationError] {
  if c.min_items is Some(n) && n < 0 {
    return Err(
      decl_error(
        "invalid_constraint", location, "minItems must not be negative", "declare minItems >= 0",
      ),
    )
  }
  if c.max_items is Some(n) && n < 0 {
    return Err(
      decl_error(
        "invalid_constraint", location, "maxItems must not be negative", "declare maxItems >= 0",
      ),
    )
  }
  if c.min_items is Some(lo) && c.max_items is Some(hi) && lo > hi {
    return Err(
      decl_error(
        "invalid_constraint",
        location,
        "minItems \{lo} is greater than maxItems \{hi}",
        "declare minItems <= maxItems",
      ),
    )
  }
  Ok(())
}

///|
/// Normalizes a MIME type to its essence: parameters stripped,
/// trimmed, lowercased (SPEC V-01a). None when not a MIME type.
fn mime_essence(text : String) -> String? {
  let essence = trim_ascii(split_char(text, ';')[0]).to_lower()
  let parts = split_char(essence, '/')
  if parts.length() != 2 {
    return None
  }
  let token_ok = fn(part : String) -> Bool {
    !part.is_empty() &&
    part.all(fn(c) {
      c.is_ascii_alphabetic() ||
      c.is_ascii_digit() ||
      "!#$&^_.+-".contains_char(c)
    })
  }
  if token_ok(parts[0]) && token_ok(parts[1]) {
    Some(essence)
  } else {
    None
  }
}

///|
fn check_file_constraints(
  location : String,
  max_size : Int64?,
  types : Array[String]?,
) -> Result[FileConstraints, DeclarationError] {
  if max_size is Some(n) && n < 0L {
    return Err(
      decl_error(
        "invalid_constraint", location, "maxSize must not be negative", "declare maxSize >= 0",
      ),
    )
  }
  let normalized : Array[String] = []
  if types is Some(declared) {
    if declared.is_empty() {
      return Err(
        decl_error(
          "invalid_constraint", location, "types must not be empty; an empty list would reject every file",
          "declare at least one MIME type or omit types",
        ),
      )
    }
    for entry in declared {
      if trim_ascii(entry).contains("/*") {
        return Err(
          decl_error(
            "invalid_constraint",
            location,
            "types entry \{entry} uses a wildcard, which is not supported",
            "declare each accepted MIME type explicitly",
          ),
        )
      }
      match mime_essence(entry) {
        None =>
          return Err(
            decl_error(
              "invalid_constraint",
              location,
              "types entry \{entry} is not a MIME type",
              "declare types like \"text/plain\"",
            ),
          )
        Some(essence) =>
          if !normalized.contains(essence) {
            normalized.push(essence)
          }
      }
    }
  }
  Ok({ max_size, types: normalized, })
}

///|
pub fn string_schema(
  min_length? : Int32,
  max_length? : Int32,
  pattern? : String,
) -> Result[Schema, DeclarationError] {
  let c : StringConstraints = { min_length, max_length, pattern, }
  check_string_constraints("string schema", c).map(fn(_) { Schema::String(c) })
}

///|
pub fn number_schema(
  min? : Double,
  max? : Double,
  int~ : Bool = false,
) -> Result[Schema, DeclarationError] {
  let c : NumberConstraints = { min, max, int, }
  check_number_constraints("number schema", c).map(fn(_) { Schema::Number(c) })
}

///|
pub fn boolean_schema() -> Schema {
  Schema::Boolean
}

///|
pub fn null_schema() -> Schema {
  Schema::Null
}

///|
pub fn literal_schema(value : @json.Json) -> Schema {
  Schema::Literal(clone_json(value))
}

///|
pub fn array_schema(
  inner : Schema,
  min_items? : Int32,
  max_items? : Int32,
) -> Result[Schema, DeclarationError] {
  let c : ArrayConstraints = { min_items, max_items, }
  check_array_constraints("array schema", c).map(fn(_) {
    Schema::Array(inner, c)
  })
}

///|
/// Object fields keep declaration order. A duplicate field name is a
/// declaration error (SPEC V-07).
pub fn object_schema(
  fields : Array[(String, Schema)],
) -> Result[Schema, DeclarationError] {
  let seen : Array[String] = []
  for (name, _) in fields {
    if seen.contains(name) {
      return Err(
        decl_error(
          "duplicate_field",
          "object schema",
          "field \{name} is declared more than once",
          "declare each field once",
        ),
      )
    }
    seen.push(name)
  }
  Ok(Schema::Object(fields.copy()))
}

///|
pub fn optional_schema(inner : Schema) -> Schema {
  Schema::Optional(inner)
}

///|
/// An empty union can never match and is a declaration error (V-07).
pub fn union_schema(
  branches : Array[Schema],
) -> Result[Schema, DeclarationError] {
  if branches.is_empty() {
    return Err(
      decl_error(
        "empty_union", "union schema", "a union with no branches matches nothing",
        "declare at least one branch",
      ),
    )
  }
  Ok(Schema::Union(branches.copy()))
}

///|
pub fn coerce_number_schema(
  min? : Double,
  max? : Double,
  int~ : Bool = false,
) -> Result[Schema, DeclarationError] {
  let c : NumberConstraints = { min, max, int, }
  check_number_constraints("coerce-number schema", c).map(fn(_) {
    Schema::CoerceNumber(c)
  })
}

///|
pub fn coerce_boolean_schema() -> Schema {
  Schema::CoerceBoolean
}

///|
pub fn email_schema() -> Schema {
  Schema::Email
}

///|
pub fn date_schema() -> Schema {
  Schema::Date
}

///|
