///|
/// Constraint application with kind checking (SPEC V-10): a
/// constraint that does not belong to the schema kind, a contradictory
/// bound pair, or a non-finite bound is a declaration error.
fn constraint_names(c : Constraints) -> Array[String] {
  let names : Array[String] = []
  if c.min is Some(_) {
    names.push("min")
  }
  if c.max is Some(_) {
    names.push("max")
  }
  if c.int {
    names.push("int")
  }
  if c.min_length is Some(_) {
    names.push("minLength")
  }
  if c.max_length is Some(_) {
    names.push("maxLength")
  }
  if c.pattern is Some(_) {
    names.push("pattern")
  }
  if c.min_items is Some(_) {
    names.push("minItems")
  }
  if c.max_items is Some(_) {
    names.push("maxItems")
  }
  if c.max_size is Some(_) {
    names.push("maxSize")
  }
  if c.types is Some(_) {
    names.push("types")
  }
  names
}

///|
fn reject_foreign(
  kind : String,
  c : Constraints,
  allowed : Array[String],
) -> Result[Unit, DeclarationError] {
  for name in constraint_names(c) {
    if !allowed.contains(name) {
      return Err(
        decl_error(
          "constraint_not_applicable",
          "\{kind} schema",
          "constraint \{name} does not belong to a \{kind} schema",
          "remove \{name} or declare it on the kind it belongs to",
        ),
      )
    }
  }
  Ok(())
}

///|
/// Applies `constraints` to a schema, replacing the corresponding
/// declared constraints. Kinds with no constraint surface (boolean,
/// null, literal, email, date, coerce-boolean, reference, composite
/// wrappers) reject every constraint: email and date already carry
/// their fixed length in the description, so an extra bound would be
/// inert in introspection and is refused instead (V-02, V-10).
pub fn Schema::constrain(
  self : Schema,
  c : Constraints,
) -> Result[Schema, DeclarationError] {
  match self {
    Schema::String(_) => {
      match reject_foreign("string", c, ["minLength", "maxLength", "pattern"]) {
        Err(e) => return Err(e)
        Ok(_) => ()
      }
      let next : StringConstraints = {
        min_length: c.min_length,
        max_length: c.max_length,
        pattern: c.pattern,
      }
      match check_string_constraints("string schema", next) {
        Err(e) => return Err(e)
        Ok(_) => ()
      }
      Ok(Schema::String(next))
    }
    Schema::Number(_) => {
      match reject_foreign("number", c, ["min", "max", "int"]) {
        Err(e) => return Err(e)
        Ok(_) => ()
      }
      let next : NumberConstraints = { min: c.min, max: c.max, int: c.int, }
      match check_number_constraints("number schema", next) {
        Err(e) => return Err(e)
        Ok(_) => ()
      }
      Ok(Schema::Number(next))
    }
    Schema::CoerceNumber(_) => {
      match reject_foreign("coerce-number", c, ["min", "max", "int"]) {
        Err(e) => return Err(e)
        Ok(_) => ()
      }
      let next : NumberConstraints = { min: c.min, max: c.max, int: c.int, }
      match check_number_constraints("coerce-number schema", next) {
        Err(e) => return Err(e)
        Ok(_) => ()
      }
      Ok(Schema::CoerceNumber(next))
    }
    Schema::Array(inner, _) => {
      match reject_foreign("array", c, ["minItems", "maxItems"]) {
        Err(e) => return Err(e)
        Ok(_) => ()
      }
      let next : ArrayConstraints = {
        min_items: c.min_items,
        max_items: c.max_items,
      }
      match check_array_constraints("array schema", next) {
        Err(e) => return Err(e)
        Ok(_) => ()
      }
      Ok(Schema::Array(inner, next))
    }
    Schema::File(_) => {
      match reject_foreign("file", c, ["maxSize", "types"]) {
        Err(e) => return Err(e)
        Ok(_) => ()
      }
      let next = match
        check_file_constraints("file schema", c.max_size, c.types) {
        Ok(v) => v
        Err(e) => return Err(e)
      }
      Ok(Schema::File(next))
    }
    other => {
      match reject_foreign(other.kind_name(), c, []) {
        Err(e) => return Err(e)
        Ok(_) => ()
      }
      Ok(other)
    }
  }
}

///|
/// The description kind name of a schema, or "custom" for a
/// hand-written validator with no description.
pub fn Schema::kind_name(self : Schema) -> String {
  match self {
    Schema::String(_) => "string"
    Schema::Number(_) => "number"
    Schema::Boolean => "boolean"
    Schema::Null => "null"
    Schema::Literal(_) => "literal"
    Schema::Array(_, _) => "array"
    Schema::Object(_) => "object"
    Schema::Optional(_) => "optional"
    Schema::Union(_) => "union"
    Schema::CoerceNumber(_) => "coerce-number"
    Schema::CoerceBoolean => "coerce-boolean"
    Schema::Email => "email"
    Schema::Date => "date"
    Schema::File(_) => "file"
    Schema::Reference(_) => "reference"
    Schema::Undescribed(inner) => inner.kind_name()
    Schema::Custom(_) => "custom"
  }
}

///|
/// Whether query/form collection should gather repeated values for a
/// field declared with this schema: array kind, possibly wrapped in
/// optional or union (SPEC C-06).
pub fn Schema::collects_repeated(self : Schema) -> Bool {
  match self {
    Schema::Array(_, _) => true
    Schema::Optional(inner) => inner.collects_repeated()
    Schema::Union(branches) => branches.any(fn(b) { b.collects_repeated() })
    Schema::Undescribed(inner) => inner.collects_repeated()
    _ => false
  }
}

///|
/// For an object schema, whether the named field collects repeated
/// values. Unknown fields and non-object schemas collect nothing.
pub fn Schema::field_collects_repeated(self : Schema, field : String) -> Bool {
  match self {
    Schema::Object(fields) => {
      for (name, field_schema) in fields {
        if name == field {
          return field_schema.collects_repeated()
        }
      }
      false
    }
    Schema::Undescribed(inner) => inner.field_collects_repeated(field)
    _ => false
  }
}

///|
/// Whether this schema is optional-wrapped (absence allowed in an
/// object field).
pub fn Schema::is_optional(self : Schema) -> Bool {
  match self {
    Schema::Optional(_) => true
    Schema::Undescribed(inner) => inner.is_optional()
    _ => false
  }
}
