//! Form field metadata (spec F-23): the server-side field binding a
//! generated form is built from, derived from an endpoint body
//! schema's description. DOM collection, error display, and focus
//! management are client-side and out of scope; the collection rules
//! that mirror multipart parsing (array fields collect every entry,
//! scalar fields take the first, an empty optional coerce field is
//! omitted) are the shared core and live here as a pure function.
//!
//! Derivation: email/date name their input types, a file field is a
//! `File` input, coerce number/boolean fields bind raw strings
//! (`text`), a plain number is `number`, a boolean is `checkbox`,
//! other string-like fields are `text`. An array field collects
//! entries (`multiple`), optional stays optional (`required` false).
//! No body or a non-object body yields no fields. A file-shaped
//! object is an object, never a file: only the description kind
//! decides. Shapes one input cannot carry (nested object, union,
//! null, undescribed) are declaration errors naming the field.

use crate::declaration_error;
use kamski_core::{DeclarationError, Value};
use kamski_validation::Schema;

/// How the endpoint body arrives; a form is generated only for
/// multipart and form bodies, but metadata derives the same way.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FormBodyKind {
    Json,
    Multipart,
    Form,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FormField {
    pub name: String,
    /// HTML input type: email, date, file, text, number, checkbox.
    pub input_type: &'static str,
    pub required: bool,
    /// Array field: collect every entry under this name.
    pub multiple: bool,
    /// File fields: accepted MIME essences, when declared.
    pub accept: Option<Vec<String>>,
    /// File fields: declared size cap in bytes, when declared.
    pub max_size: Option<u64>,
    /// The field schema's description, for constraint rendering
    /// (minLength, pattern, bounds) by the form generator.
    pub description: Value,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FormMetadata {
    pub fields: Vec<FormField>,
    /// Whether submission must be `multipart/form-data` (any file
    /// field, or a multipart body declaration).
    pub multipart: bool,
}

/// Derive field bindings from a body schema. `None` body and
/// non-object bodies produce empty metadata, not an error.
pub fn form_metadata(
    body: Option<&Schema>,
    kind: FormBodyKind,
) -> Result<FormMetadata, DeclarationError> {
    let mut fields = Vec::new();
    if let Some(schema) = body
        && let Some(object_fields) = schema.object_fields()
    {
        for (name, field_schema) in object_fields {
            fields.push(field_binding(name, field_schema)?);
        }
    }
    let multipart =
        kind == FormBodyKind::Multipart || fields.iter().any(|field| field.input_type == "file");
    Ok(FormMetadata { fields, multipart })
}

fn field_binding(name: &str, schema: &Schema) -> Result<FormField, DeclarationError> {
    let description = schema.description().ok_or_else(|| {
        declaration_error(format!(
            "form field {name:?} has no schema description, so no input \
             can be bound; declare the field with a described schema"
        ))
    })?;
    let (inner, required) = unwrap_optional(&description);
    let (element, multiple) = if inner.get("kind").and_then(Value::as_str) == Some("array") {
        let items = inner.get("items").cloned().unwrap_or(Value::Null);
        let (element, element_required) = unwrap_optional(&items);
        if !element_required {
            return Err(declaration_error(format!(
                "form field {name:?} is an array of optional values, \
                 which form entries cannot represent; drop the inner \
                 optional"
            )));
        }
        (element, true)
    } else {
        (inner, false)
    };
    let input_type = input_type_for(name, &element)?;
    let (accept, max_size) = if element.get("kind").and_then(Value::as_str) == Some("file") {
        let accept = element.get("types").and_then(Value::as_array).map(|types| {
            types
                .iter()
                .filter_map(|t| t.as_str().map(str::to_string))
                .collect()
        });
        let max_size = element.get("maxSize").and_then(Value::as_u64);
        (accept, max_size)
    } else {
        (None, None)
    };
    Ok(FormField {
        name: name.to_string(),
        input_type,
        required,
        multiple,
        accept,
        max_size,
        description,
    })
}

/// Strip `optional` layers; the second value is `required`.
fn unwrap_optional(description: &Value) -> (Value, bool) {
    let mut current = description.clone();
    let mut required = true;
    while current.get("kind").and_then(Value::as_str) == Some("optional") {
        required = false;
        current = current.get("inner").cloned().unwrap_or(Value::Null);
    }
    (current, required)
}

fn input_type_for(name: &str, description: &Value) -> Result<&'static str, DeclarationError> {
    let kind = description
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("");
    Ok(match kind {
        "string" => match description.get("format").and_then(Value::as_str) {
            Some("email") => "email",
            Some("date") => "date",
            _ => "text",
        },
        // Coerce fields arrive as raw strings; the input binds text
        // and the server converts (spec F-23).
        "coerce-number" | "coerce-boolean" | "reference" => "text",
        "number" => "number",
        "boolean" => "checkbox",
        "file" => "file",
        "literal" if description.get("value").is_some_and(Value::is_string) => "text",
        _ => {
            return Err(declaration_error(format!(
                "form field {name:?} has schema kind {kind:?}, which a \
                 single form input cannot carry; declare a string-like, \
                 number, boolean, file, or array-of-those field, or \
                 submit this endpoint without a generated form"
            )));
        }
    })
}

/// Apply the shared collection rules to raw form entries (name,
/// value) in arrival order, producing the object value validation
/// then checks: array fields collect every entry, scalar fields take
/// the first, an empty entry for an optional coerce field is omitted
/// (an untouched optional number is absent, not invalid), and
/// undeclared names are dropped. File entries are the caller's
/// file-object values, passed through untouched.
pub fn collect_form_entries(metadata: &FormMetadata, entries: &[(String, Value)]) -> Value {
    let mut object = serde_json::Map::new();
    for field in &metadata.fields {
        let values: Vec<&Value> = entries
            .iter()
            .filter(|(name, _)| name == &field.name)
            .map(|(_, value)| value)
            .collect();
        if field.multiple {
            if !values.is_empty() {
                object.insert(
                    field.name.clone(),
                    Value::Array(values.into_iter().cloned().collect()),
                );
            }
        } else if let Some(first) = values.first() {
            if !field.required && is_empty_coerce(field, first) {
                continue;
            }
            object.insert(field.name.clone(), (*first).clone());
        }
    }
    Value::Object(object)
}

fn is_empty_coerce(field: &FormField, value: &Value) -> bool {
    let (inner, _) = unwrap_optional(&field.description);
    matches!(
        inner.get("kind").and_then(Value::as_str),
        Some("coerce-number") | Some("coerce-boolean")
    ) && value.as_str().is_some_and(|text| text.trim().is_empty())
}
