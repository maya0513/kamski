//! Self-description and introspection (spec V-02): the shape OpenAPI
//! generation, placement rules, and form metadata consume.

use crate::checks::normalize_number;
use crate::{Map, Schema, Value};
use serde_json::json;

fn obj(pairs: Vec<(&str, Value)>) -> Value {
    let mut map = Map::new();
    for (key, value) in pairs {
        map.insert(key.to_string(), value);
    }
    Value::Object(map)
}

fn bounds(map: &mut Map<String, Value>, min: Option<usize>, max: Option<usize>) {
    if let Some(min) = min {
        map.insert("minLength".to_string(), json!(min));
    }
    if let Some(max) = max {
        map.insert("maxLength".to_string(), json!(max));
    }
}

impl Schema {
    /// The declaration as a JSON value, exactly as declared: an option
    /// that was not set has no key. `None` when this schema or anything
    /// inside it is undescribed (spec V-02); every composite containing
    /// an undescribed part loses its description as a whole.
    ///
    /// Shapes: `string`/`number` carry their constraints (`int` only
    /// when true), email is `{kind:"string",format:"email",
    /// maxLength:254}`, date likewise with `format:"date",maxLength:10`,
    /// coerce kinds are `coerce-number` (with numeric constraints) and
    /// `coerce-boolean`, object is `{kind:"object",fields:{name:desc}}`
    /// in declaration order, array is `{kind:"array",items:desc}` plus
    /// bounds, optional is `{kind:"optional",inner:desc}`, union is
    /// `{kind:"union",branches:[desc]}`, literal is
    /// `{kind:"literal",value}`, file is `{kind:"file"}` plus
    /// `maxSize`/`types` when set, reference is
    /// `{kind:"reference",collection}`.
    pub fn description(&self) -> Option<Value> {
        Some(match self {
            Schema::String {
                min_length,
                max_length,
                pattern,
            } => {
                let mut map = Map::new();
                map.insert("kind".to_string(), json!("string"));
                bounds(&mut map, *min_length, *max_length);
                if let Some(pattern) = pattern {
                    map.insert("pattern".to_string(), json!(pattern));
                }
                Value::Object(map)
            }
            Schema::Number { int, min, max } => numeric_description("number", *int, *min, *max),
            Schema::Boolean => obj(vec![("kind", json!("boolean"))]),
            Schema::Null => obj(vec![("kind", json!("null"))]),
            Schema::Literal(value) => {
                obj(vec![("kind", json!("literal")), ("value", value.clone())])
            }
            Schema::Email => obj(vec![
                ("kind", json!("string")),
                ("format", json!("email")),
                ("maxLength", json!(254)),
            ]),
            Schema::Date => obj(vec![
                ("kind", json!("string")),
                ("format", json!("date")),
                ("maxLength", json!(10)),
            ]),
            Schema::Object(fields) => {
                let mut field_map = Map::new();
                for (name, schema) in fields {
                    field_map.insert(name.clone(), schema.description()?);
                }
                obj(vec![
                    ("kind", json!("object")),
                    ("fields", Value::Object(field_map)),
                ])
            }
            Schema::Array {
                inner,
                min_length,
                max_length,
            } => {
                let mut map = Map::new();
                map.insert("kind".to_string(), json!("array"));
                map.insert("items".to_string(), inner.description()?);
                bounds(&mut map, *min_length, *max_length);
                Value::Object(map)
            }
            Schema::Optional(inner) => obj(vec![
                ("kind", json!("optional")),
                ("inner", inner.description()?),
            ]),
            Schema::Union(branches) => {
                let mut described = Vec::with_capacity(branches.len());
                for branch in branches {
                    described.push(branch.description()?);
                }
                obj(vec![
                    ("kind", json!("union")),
                    ("branches", Value::Array(described)),
                ])
            }
            Schema::CoerceNumber { int, min, max } => {
                numeric_description("coerce-number", *int, *min, *max)
            }
            Schema::CoerceBoolean => obj(vec![("kind", json!("coerce-boolean"))]),
            Schema::File { max_size, types } => {
                let mut map = Map::new();
                map.insert("kind".to_string(), json!("file"));
                if let Some(max_size) = max_size {
                    map.insert("maxSize".to_string(), json!(max_size));
                }
                if let Some(types) = types {
                    map.insert("types".to_string(), json!(types));
                }
                Value::Object(map)
            }
            Schema::Reference { collection } => obj(vec![
                ("kind", json!("reference")),
                ("collection", json!(collection)),
            ]),
            Schema::Undescribed(_) => return None,
        })
    }

    /// This schema as a JSON Schema (OpenAPI 3.1 dialect), or `None`
    /// when undescribed. Coerce schemas describe the value after
    /// conversion (a constrained number / a boolean, spec B-30), array
    /// bounds become `minItems`/`maxItems`, an object's `required`
    /// lists the fields that do not accept absence, and unset bounds
    /// have no key. A file is `{type:"string",format:"binary"}` (its
    /// size/type constraints stay in `description()`), a reference is a
    /// non-empty string carrying `x-kamski-reference`.
    pub fn json_schema(&self) -> Option<Value> {
        Some(match self {
            Schema::String {
                min_length,
                max_length,
                pattern,
            } => {
                let mut map = Map::new();
                map.insert("type".to_string(), json!("string"));
                bounds(&mut map, *min_length, *max_length);
                if let Some(pattern) = pattern {
                    map.insert("pattern".to_string(), json!(pattern));
                }
                Value::Object(map)
            }
            Schema::Number { int, min, max } | Schema::CoerceNumber { int, min, max } => {
                let mut map = Map::new();
                map.insert(
                    "type".to_string(),
                    json!(if *int { "integer" } else { "number" }),
                );
                if let Some(min) = min {
                    map.insert("minimum".to_string(), normalize_number(*min));
                }
                if let Some(max) = max {
                    map.insert("maximum".to_string(), normalize_number(*max));
                }
                Value::Object(map)
            }
            Schema::Boolean | Schema::CoerceBoolean => obj(vec![("type", json!("boolean"))]),
            Schema::Null => obj(vec![("type", json!("null"))]),
            Schema::Literal(value) => obj(vec![("const", value.clone())]),
            Schema::Email => obj(vec![
                ("type", json!("string")),
                ("format", json!("email")),
                ("maxLength", json!(254)),
            ]),
            Schema::Date => obj(vec![
                ("type", json!("string")),
                ("format", json!("date")),
                ("maxLength", json!(10)),
            ]),
            Schema::Object(fields) => {
                let mut properties = Map::new();
                let mut required = Vec::new();
                for (name, schema) in fields {
                    properties.insert(name.clone(), schema.json_schema()?);
                    if !schema.accepts_undefined() {
                        required.push(json!(name));
                    }
                }
                let mut map = Map::new();
                map.insert("type".to_string(), json!("object"));
                map.insert("properties".to_string(), Value::Object(properties));
                if !required.is_empty() {
                    map.insert("required".to_string(), Value::Array(required));
                }
                Value::Object(map)
            }
            Schema::Array {
                inner,
                min_length,
                max_length,
            } => {
                let mut map = Map::new();
                map.insert("type".to_string(), json!("array"));
                map.insert("items".to_string(), inner.json_schema()?);
                if let Some(min) = min_length {
                    map.insert("minItems".to_string(), json!(min));
                }
                if let Some(max) = max_length {
                    map.insert("maxItems".to_string(), json!(max));
                }
                Value::Object(map)
            }
            Schema::Optional(inner) => inner.json_schema()?,
            Schema::Union(branches) => {
                let mut described = Vec::with_capacity(branches.len());
                for branch in branches {
                    described.push(branch.json_schema()?);
                }
                obj(vec![("anyOf", Value::Array(described))])
            }
            Schema::File { .. } => {
                obj(vec![("type", json!("string")), ("format", json!("binary"))])
            }
            Schema::Reference { collection } => obj(vec![
                ("type", json!("string")),
                ("minLength", json!(1)),
                ("x-kamski-reference", json!(collection)),
            ]),
            Schema::Undescribed(_) => return None,
        })
    }

    /// The HTML input type a generated form binds this field to (spec
    /// F-23), unwrapping `optional`: email/date/file name their input
    /// types, coerce fields and other string-like fields are raw text,
    /// number is `number`, boolean is `checkbox`. `None` for shapes a
    /// single input cannot carry (object, array, union, null,
    /// non-string literal, undescribed).
    pub fn form_input_type(&self) -> Option<&'static str> {
        Some(match self {
            Schema::Email => "email",
            Schema::Date => "date",
            Schema::File { .. } => "file",
            Schema::Number { .. } => "number",
            Schema::Boolean => "checkbox",
            Schema::String { .. }
            | Schema::CoerceNumber { .. }
            | Schema::CoerceBoolean
            | Schema::Reference { .. } => "text",
            Schema::Literal(value) if value.is_string() => "text",
            Schema::Optional(inner) => return inner.form_input_type(),
            _ => return None,
        })
    }

    pub fn object_fields(&self) -> Option<&[(String, Schema)]> {
        match self {
            Schema::Object(fields) => Some(fields),
            Schema::Undescribed(inner) => inner.object_fields(),
            _ => None,
        }
    }

    /// Whether this schema can accept a single path segment / query value,
    /// which arrives as a string: string-like kinds, string literals,
    /// references, unions of string-like branches, optionally wrapped.
    pub fn is_string_like(&self) -> bool {
        match self {
            Schema::String { .. }
            | Schema::Email
            | Schema::Date
            | Schema::CoerceNumber { .. }
            | Schema::CoerceBoolean
            | Schema::Reference { .. } => true,
            Schema::Literal(value) => value.is_string(),
            Schema::Optional(inner) | Schema::Undescribed(inner) => inner.is_string_like(),
            Schema::Union(branches) => {
                !branches.is_empty() && branches.iter().all(Schema::is_string_like)
            }
            _ => false,
        }
    }

    /// Whether this schema is an array of string-like elements, as a rest
    /// parameter requires. An optional-wrapped array and optional
    /// elements do not qualify.
    pub fn is_string_array(&self) -> bool {
        match self {
            Schema::Array { inner, .. } => inner.is_string_like() && !inner.accepts_undefined(),
            Schema::Undescribed(inner) => inner.is_string_array(),
            _ => false,
        }
    }

    /// Whether a query key declared with this schema collects repeated
    /// values into an array: array, optionally/union wrapped.
    pub fn is_array_like(&self) -> bool {
        match self {
            Schema::Array { .. } => true,
            Schema::Optional(inner) | Schema::Undescribed(inner) => inner.is_array_like(),
            Schema::Union(branches) => branches.iter().any(Schema::is_array_like),
            _ => false,
        }
    }

    /// Whether absence (a missing object key) is acceptable: `optional`,
    /// or a union with a branch that accepts absence.
    pub fn accepts_undefined(&self) -> bool {
        match self {
            Schema::Optional(_) => true,
            Schema::Undescribed(inner) => inner.accepts_undefined(),
            Schema::Union(branches) => branches.iter().any(Schema::accepts_undefined),
            _ => false,
        }
    }

    /// Whether this schema and everything inside it carries a
    /// description (spec V-02). Placement rules that need a description
    /// reject a schema for which this is false.
    pub fn is_described(&self) -> bool {
        match self {
            Schema::Undescribed(_) => false,
            Schema::Object(fields) => fields.iter().all(|(_, s)| s.is_described()),
            Schema::Array { inner, .. } | Schema::Optional(inner) => inner.is_described(),
            Schema::Union(branches) => branches.iter().all(Schema::is_described),
            _ => true,
        }
    }

    /// Whether a coerce schema occurs anywhere inside (spec B-05
    /// placement: query/params/multipart only).
    pub fn contains_coerce(&self) -> bool {
        self.contains(&|s| matches!(s, Schema::CoerceNumber { .. } | Schema::CoerceBoolean))
    }

    /// Whether a file schema occurs anywhere inside (spec B-05
    /// placement: multipart body only).
    pub fn contains_file(&self) -> bool {
        self.contains(&|s| matches!(s, Schema::File { .. }))
    }

    fn contains(&self, pred: &dyn Fn(&Schema) -> bool) -> bool {
        if pred(self) {
            return true;
        }
        match self {
            Schema::Object(fields) => fields.iter().any(|(_, s)| s.contains(pred)),
            Schema::Array { inner, .. } | Schema::Optional(inner) | Schema::Undescribed(inner) => {
                inner.contains(pred)
            }
            Schema::Union(branches) => branches.iter().any(|s| s.contains(pred)),
            _ => false,
        }
    }
}

fn numeric_description(kind: &str, int: bool, min: Option<f64>, max: Option<f64>) -> Value {
    let mut map = Map::new();
    map.insert("kind".to_string(), json!(kind));
    if int {
        map.insert("int".to_string(), json!(true));
    }
    if let Some(min) = min {
        map.insert("min".to_string(), normalize_number(min));
    }
    if let Some(max) = max {
        map.insert("max".to_string(), normalize_number(max));
    }
    Value::Object(map)
}
