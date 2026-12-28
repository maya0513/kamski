///|
/// Form field metadata (SPEC F-23), derived from the endpoint body
/// schema description — the same declaration the generated client
/// and OpenAPI read. One input carries one scalar: nested objects,
/// unions, null, and undescribed schemas are declaration errors
/// naming the field. Collection rules are shared with the backend
/// multipart/form reading (B-11) as a pure function; DOM collection
/// and error display are client-side.
pub(all) struct FormField {
  name : String
  input_type : String
  required : Bool
  multiple : Bool
  accept : Array[String]
  kind : String
}

///|
fn form_error(field : String, cause : String) -> @validation.DeclarationError {
  decl_error(
    "invalid_form_field",
    "form field \{field}",
    cause,
    "declare the field as a scalar, an optional scalar, or an array of scalars",
  )
}

///|
fn scalar_input_type(
  field : String,
  description : @json.Json,
) -> Result[(String, Array[String]), @validation.DeclarationError] {
  let kind = json_string(@validation.json_field(description, "kind"))
    .unwrap_or("")
  match kind {
    "string" => {
      let format = json_string(@validation.json_field(description, "format"))
      match format {
        Some("email") => Ok(("email", []))
        Some("date") => Ok(("date", []))
        _ => Ok(("text", []))
      }
    }
    "file" => {
      let accept = match @validation.json_field(description, "types") {
        Some(@json.Json::Array(items)) =>
          items.filter_map(fn(item) {
            match item {
              @json.Json::String(text) => Some(text)
              _ => None
            }
          })
        _ => []
      }
      Ok(("file", accept))
    }
    "coerce-number" | "coerce-boolean" => Ok(("text", []))
    "number" => Ok(("number", []))
    "boolean" => Ok(("checkbox", []))
    "reference" => Ok(("text", []))
    "literal" =>
      match @validation.json_field(description, "value") {
        Some(@json.Json::String(_)) => Ok(("text", []))
        _ =>
          Err(
            form_error(
              field,
              "a non-string literal cannot be carried by one input",
            ),
          )
      }
    _ =>
      Err(
        form_error(
          field,
          "kind \{kind} cannot be carried by one input",
        ),
      )
  }
}

///|
fn form_field_for(
  name : String,
  description : @json.Json,
) -> Result[FormField, @validation.DeclarationError] {
  let kind = json_string(@validation.json_field(description, "kind"))
    .unwrap_or("")
  match kind {
    "optional" =>
      match @validation.json_field(description, "inner") {
        Some(inner) => {
          let field = match form_field_for(name, inner) {
            Ok(field) => field
            Err(error) => return Err(error)
          }
          Ok({
            name,
            input_type: field.input_type,
            required: false,
            multiple: field.multiple,
            accept: field.accept,
            kind: field.kind,
          })
        }
        None => Err(form_error(name, "the optional field has no inner schema"))
      }
    "array" =>
      match @validation.json_field(description, "items") {
        Some(items) => {
          let item_kind = json_string(@validation.json_field(items, "kind"))
            .unwrap_or("")
          match scalar_input_type(name, items) {
            Ok((input_type, accept)) =>
              Ok({
                name,
                input_type,
                required: true,
                multiple: true,
                accept,
                kind: item_kind,
              })
            Err(error) => Err(error)
          }
        }
        None => Err(form_error(name, "the array field has no item schema"))
      }
    _ =>
      match scalar_input_type(name, description) {
        Ok((input_type, accept)) =>
          Ok({
            name,
            input_type,
            required: true,
            multiple: false,
            accept,
            kind,
          })
        Err(error) => Err(error)
      }
  }
}

///|
/// Form fields for one endpoint declaration (backend introspection
/// form). No body or a non-object body has no fields; an undescribed
/// body is an error because its fields cannot be derived.
pub fn form_fields(
  declaration : @json.Json,
) -> Result[Array[FormField], @validation.DeclarationError] {
  let input = @validation.json_field(declaration, "input")
  let body_kind = input
    .bind(fn(value) { @validation.json_field(value, "bodyKind") })
    .bind(fn(value) {
      match value {
        @json.Json::String(text) => Some(text)
        _ => None
      }
    })
    .unwrap_or("none")
  if body_kind == "none" {
    return Ok([])
  }
  let body = input.bind(fn(value) { @validation.json_field(value, "body") })
  match body {
    None | Some(@json.Json::Null) =>
      Err(
        decl_error(
          "invalid_form_field",
          "form",
          "the body schema has no description, so form fields cannot be derived",
          "declare the body with described kinds",
        ),
      )
    Some(description) => {
      let kind = json_string(@validation.json_field(description, "kind"))
      if kind != Some("object") {
        return Ok([])
      }
      let fields = match @validation.json_field(description, "fields") {
        Some(@json.Json::Array(fields)) => fields
        _ => []
      }
      let result : Array[FormField] = []
      for field in fields {
        let name = json_string(@validation.json_field(field, "name"))
          .unwrap_or("")
        let schema = @validation.json_field(field, "schema")
          .unwrap_or(@json.Json::null())
        match form_field_for(name, schema) {
          Ok(form_field) => result.push(form_field)
          Err(error) => return Err(error)
        }
      }
      Ok(result)
    }
  }
}

///|
/// Collects submitted form entries into the body value, sharing the
/// backend rules (B-11): array fields collect every entry, scalar
/// fields take the first, and an empty optional coerce field is
/// omitted. Unknown entries are kept for validation to strip.
pub fn collect_form_values(
  fields : Array[FormField],
  entries : Array[(String, String)],
) -> @json.Json {
  let pairs : Array[(String, @json.Json)] = []
  let known : Array[String] = []
  for field in fields {
    known.push(field.name)
    let values = entries
      .filter(fn(entry) { entry.0 == field.name })
      .map(fn(entry) { entry.1 })
    if field.multiple {
      if !values.is_empty() || field.required {
        pairs.push((
          field.name,
          @json.Json::array(
            values.map(fn(value) { @json.Json::string(value) }),
          ),
        ))
      }
    } else if !values.is_empty() {
      let value = values[0]
      let empty_optional_coerce = value.is_empty() &&
        !field.required &&
        (field.kind == "coerce-number" || field.kind == "coerce-boolean")
      if !empty_optional_coerce {
        pairs.push((field.name, @json.Json::string(value)))
      }
    }
  }
  for (name, value) in entries {
    if !known.contains(name) &&
      !pairs.any(fn(pair) { pair.0 == name }) {
      pairs.push((name, @json.Json::string(value)))
    }
  }
  @validation.json_object(pairs)
}
