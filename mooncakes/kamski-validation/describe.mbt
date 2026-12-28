///|
/// Self-description (SPEC V-02). Unset options have no key at all.
/// Object fields are an ordered array of {name, schema} pairs because
/// declaration order is part of the spec and JSON object key order is
/// not. A composite containing an undescribed or custom schema loses
/// its description as a whole; placements that need a description
/// must reject None rather than guess.
fn opt_pair(
  pairs : Array[(String, @json.Json)],
  name : String,
  value : @json.Json?,
) -> Unit {
  if value is Some(v) {
    pairs.push((name, v))
  }
}

///|
fn number_pairs(
  kind : String,
  c : NumberConstraints,
) -> Array[(String, @json.Json)] {
  let pairs : Array[(String, @json.Json)] = [("kind", @json.Json::string(kind))]
  if c.int {
    pairs.push(("int", @json.Json::boolean(true)))
  }
  opt_pair(pairs, "min", c.min.map(fn(n) { @json.Json::number(n) }))
  opt_pair(pairs, "max", c.max.map(fn(n) { @json.Json::number(n) }))
  pairs
}

///|
/// The description JSON, or None when this schema (or anything inside
/// it) has no description. Every call builds a fresh value, so
/// mutating a returned description cannot reach the schema (X-03).
pub fn Schema::description(self : Schema) -> @json.Json? {
  match self {
    Schema::String(c) => {
      let pairs : Array[(String, @json.Json)] = [
        ("kind", @json.Json::string("string")),
      ]
      opt_pair(
        pairs,
        "minLength",
        c.min_length.map(fn(n) { @json.Json::number(n.to_double()) }),
      )
      opt_pair(
        pairs,
        "maxLength",
        c.max_length.map(fn(n) { @json.Json::number(n.to_double()) }),
      )
      opt_pair(pairs, "pattern", c.pattern.map(fn(s) { @json.Json::string(s) }))
      Some(json_object(pairs))
    }
    Schema::Number(c) => Some(json_object(number_pairs("number", c)))
    Schema::Boolean =>
      Some(json_object([("kind", @json.Json::string("boolean"))]))
    Schema::Null => Some(json_object([("kind", @json.Json::string("null"))]))
    Schema::Literal(value) =>
      Some(
        json_object([
          ("kind", @json.Json::string("literal")),
          ("value", clone_json(value)),
        ]),
      )
    Schema::Array(inner, c) =>
      match inner.description() {
        None => None
        Some(inner_desc) => {
          let pairs : Array[(String, @json.Json)] = [
            ("kind", @json.Json::string("array")),
            ("items", inner_desc),
          ]
          opt_pair(
            pairs,
            "minItems",
            c.min_items.map(fn(n) { @json.Json::number(n.to_double()) }),
          )
          opt_pair(
            pairs,
            "maxItems",
            c.max_items.map(fn(n) { @json.Json::number(n.to_double()) }),
          )
          Some(json_object(pairs))
        }
      }
    Schema::Object(fields) => {
      let described : Array[@json.Json] = []
      for (name, field_schema) in fields {
        match field_schema.description() {
          None => return None
          Some(desc) =>
            described.push(
              json_object([("name", @json.Json::string(name)), ("schema", desc)]),
            )
        }
      }
      Some(
        json_object([
          ("kind", @json.Json::string("object")),
          ("fields", @json.Json::array(described)),
        ]),
      )
    }
    Schema::Optional(inner) =>
      inner
      .description()
      .map(fn(desc) {
        json_object([("kind", @json.Json::string("optional")), ("inner", desc)])
      })
    Schema::Union(branches) => {
      let described : Array[@json.Json] = []
      for branch in branches {
        match branch.description() {
          None => return None
          Some(desc) => described.push(desc)
        }
      }
      Some(
        json_object([
          ("kind", @json.Json::string("union")),
          ("branches", @json.Json::array(described)),
        ]),
      )
    }
    Schema::CoerceNumber(c) =>
      Some(json_object(number_pairs("coerce-number", c)))
    Schema::CoerceBoolean =>
      Some(json_object([("kind", @json.Json::string("coerce-boolean"))]))
    Schema::Email =>
      Some(
        json_object([
          ("kind", @json.Json::string("string")),
          ("format", @json.Json::string("email")),
          ("maxLength", @json.Json::number(254)),
        ]),
      )
    Schema::Date =>
      Some(
        json_object([
          ("kind", @json.Json::string("string")),
          ("format", @json.Json::string("date")),
          ("maxLength", @json.Json::number(10)),
        ]),
      )
    Schema::File(c) => {
      let pairs : Array[(String, @json.Json)] = [
        ("kind", @json.Json::string("file")),
      ]
      opt_pair(
        pairs,
        "maxSize",
        c.max_size.map(fn(n) { @json.Json::number(n.to_double()) }),
      )
      if !c.types.is_empty() {
        pairs.push(
          (
            "types",
            @json.Json::array(c.types.map(fn(s) { @json.Json::string(s) })),
          ),
        )
      }
      Some(json_object(pairs))
    }
    Schema::Reference(collection) =>
      Some(
        json_object([
          ("kind", @json.Json::string("reference")),
          ("collection", @json.Json::string(collection)),
        ]),
      )
    Schema::Undescribed(_) | Schema::Custom(_) => None
  }
}

///|
fn number_json_schema(c : NumberConstraints) -> @json.Json {
  let pairs : Array[(String, @json.Json)] = [
    ("type", @json.Json::string(if c.int { "integer" } else { "number" })),
  ]
  opt_pair(pairs, "minimum", c.min.map(fn(n) { @json.Json::number(n) }))
  opt_pair(pairs, "maximum", c.max.map(fn(n) { @json.Json::number(n) }))
  json_object(pairs)
}

///|
/// JSON Schema in the OpenAPI 3.1 dialect, derived from the same
/// declaration (SPEC V-02): coerce becomes the converted type, file
/// becomes binary string, reference carries x-kamski-reference.
pub fn Schema::json_schema(self : Schema) -> @json.Json? {
  match self {
    Schema::String(c) => {
      let pairs : Array[(String, @json.Json)] = [
        ("type", @json.Json::string("string")),
      ]
      opt_pair(
        pairs,
        "minLength",
        c.min_length.map(fn(n) { @json.Json::number(n.to_double()) }),
      )
      opt_pair(
        pairs,
        "maxLength",
        c.max_length.map(fn(n) { @json.Json::number(n.to_double()) }),
      )
      opt_pair(pairs, "pattern", c.pattern.map(fn(s) { @json.Json::string(s) }))
      Some(json_object(pairs))
    }
    Schema::Number(c) => Some(number_json_schema(c))
    Schema::Boolean =>
      Some(json_object([("type", @json.Json::string("boolean"))]))
    Schema::Null => Some(json_object([("type", @json.Json::string("null"))]))
    Schema::Literal(value) => Some(json_object([("const", clone_json(value))]))
    Schema::Array(inner, c) =>
      match inner.json_schema() {
        None => None
        Some(items) => {
          let pairs : Array[(String, @json.Json)] = [
            ("type", @json.Json::string("array")),
            ("items", items),
          ]
          opt_pair(
            pairs,
            "minItems",
            c.min_items.map(fn(n) { @json.Json::number(n.to_double()) }),
          )
          opt_pair(
            pairs,
            "maxItems",
            c.max_items.map(fn(n) { @json.Json::number(n.to_double()) }),
          )
          Some(json_object(pairs))
        }
      }
    Schema::Object(fields) => {
      let properties : Map[String, @json.Json] = Map([])
      let required : Array[@json.Json] = []
      for (name, field_schema) in fields {
        match field_schema.json_schema() {
          None => return None
          Some(desc) => {
            properties[name] = desc
            if !field_schema.is_optional() {
              required.push(@json.Json::string(name))
            }
          }
        }
      }
      let pairs : Array[(String, @json.Json)] = [
        ("type", @json.Json::string("object")),
        ("properties", @json.Json::object(properties)),
      ]
      if !required.is_empty() {
        pairs.push(("required", @json.Json::array(required)))
      }
      Some(json_object(pairs))
    }
    Schema::Optional(inner) => inner.json_schema()
    Schema::Union(branches) => {
      let described : Array[@json.Json] = []
      for branch in branches {
        match branch.json_schema() {
          None => return None
          Some(desc) => described.push(desc)
        }
      }
      Some(json_object([("anyOf", @json.Json::array(described))]))
    }
    Schema::CoerceNumber(c) => Some(number_json_schema(c))
    Schema::CoerceBoolean =>
      Some(json_object([("type", @json.Json::string("boolean"))]))
    Schema::Email =>
      Some(
        json_object([
          ("type", @json.Json::string("string")),
          ("format", @json.Json::string("email")),
          ("maxLength", @json.Json::number(254)),
        ]),
      )
    Schema::Date =>
      Some(
        json_object([
          ("type", @json.Json::string("string")),
          ("format", @json.Json::string("date")),
          ("maxLength", @json.Json::number(10)),
        ]),
      )
    Schema::File(_) =>
      Some(
        json_object([
          ("type", @json.Json::string("string")),
          ("format", @json.Json::string("binary")),
        ]),
      )
    Schema::Reference(collection) =>
      Some(
        json_object([
          ("type", @json.Json::string("string")),
          ("minLength", @json.Json::number(1)),
          ("x-kamski-reference", @json.Json::string(collection)),
        ]),
      )
    Schema::Undescribed(_) | Schema::Custom(_) => None
  }
}
