/// Placement rules (B-05). Where a schema may sit is decided from
/// its description-bearing structure: coerce belongs to query,
/// params, headers, and form-like bodies; file belongs to multipart
/// only; params are string-like. A schema without a description
/// cannot be placement-checked, so it is rejected rather than
/// guessed at.

///|
fn check_described(
  schema : @validation.Schema,
  location : String,
) -> Unit raise DeclarationRaised {
  match schema.description() {
    Some(_) => ()
    None =>
      raise DeclarationRaised(
        decl_error(
          "undescribed_schema", location, "the schema has no description, so placement, OpenAPI, and client generation cannot read it",
          "declare the schema with the described schema constructors",
        ),
      )
  }
}

///|
fn check_placement(
  schema : @validation.Schema,
  location : String,
  allow_coerce : Bool,
  allow_file : Bool,
) -> Unit raise DeclarationRaised {
  check_described(schema, location)
  match schema {
    @validation.Schema::CoerceNumber(_) | @validation.Schema::CoerceBoolean =>
      if allow_coerce {
        ()
      } else {
        raise DeclarationRaised(
          decl_error(
            "misplaced_coerce", location, "a coerce schema is declared where input arrives already typed",
            "move coerce to query, params, headers, or a form or multipart body",
          ),
        )
      }
    @validation.Schema::File(_) =>
      if allow_file {
        ()
      } else {
        raise DeclarationRaised(
          decl_error(
            "misplaced_file", location, "a file schema is declared outside a multipart body",
            "declare file fields in a multipart body only",
          ),
        )
      }
    @validation.Schema::Array(inner, _) =>
      check_placement(inner, location, allow_coerce, allow_file)
    @validation.Schema::Optional(inner) =>
      check_placement(inner, location, allow_coerce, allow_file)
    @validation.Schema::Object(fields) => {
      for (name, field) in fields {
        check_placement(field, location + "." + name, allow_coerce, allow_file)
      }
      ()
    }
    @validation.Schema::Union(branches) => {
      for branch in branches {
        check_placement(branch, location, allow_coerce, allow_file)
      }
      ()
    }
    _ => ()
  }
}

///|
/// String-like: the shapes a path segment can honestly fill (B-05).
fn is_string_like(schema : @validation.Schema) -> Bool {
  match schema {
    @validation.Schema::String(_) => true
    @validation.Schema::Email => true
    @validation.Schema::Date => true
    @validation.Schema::Reference(_) => true
    @validation.Schema::Literal(@json.Json::String(_)) => true
    @validation.Schema::CoerceNumber(_) => true
    @validation.Schema::CoerceBoolean => true
    @validation.Schema::Optional(inner) => is_string_like(inner)
    @validation.Schema::Union(branches) =>
      !branches.is_empty() && branches.all(is_string_like)
    _ => false
  }
}

///|
fn object_fields(
  schema : @validation.Schema,
) -> Array[(String, @validation.Schema)]? {
  match schema {
    @validation.Schema::Object(fields) => Some(fields)
    _ => None
  }
}

///|
/// Params schema against the route pattern: fields cover exactly the
/// pattern params, each string-like, the rest param an array of
/// string-like with no optional wrap or element (B-05).
fn check_params_schema(
  schema : @validation.Schema,
  pattern : @core.RoutePattern,
  location : String,
) -> Unit raise DeclarationRaised {
  check_described(schema, location)
  let fields = match object_fields(schema) {
    Some(fields) => fields
    None =>
      raise DeclarationRaised(
        decl_error(
          "invalid_params_schema", location, "the params schema is not an object schema",
          "declare params as an object with one field per path param",
        ),
      )
  }
  let rest_name = pattern.rest_name()
  for name in pattern.param_names() {
    match find_field(fields, name) {
      None =>
        raise DeclarationRaised(
          decl_error(
            "missing_param_field",
            location,
            "path param \{name} has no field in the params schema",
            "declare a field for every path param, or drop the params schema",
          ),
        )
      Some((_, field)) => {
        if Some(name) == rest_name {
          match field {
            @validation.Schema::Array(element, _) =>
              if element.is_optional() || !is_string_like(element) {
                raise DeclarationRaised(
                  decl_error(
                    "invalid_rest_param",
                    location + "." + name,
                    "the rest param element is optional or not string-like",
                    "declare the rest param as an array of string-like values",
                  ),
                )
              }
            _ =>
              raise DeclarationRaised(
                decl_error(
                  "invalid_rest_param",
                  location + "." + name,
                  "the rest param is not declared as an array schema",
                  "declare the rest param as an array of string-like values",
                ),
              )
          }
        } else if !is_string_like(field) {
          raise DeclarationRaised(
            decl_error(
              "invalid_param_schema",
              location + "." + name,
              "path param \{name} is not string-like",
              "declare params as string, literal, reference, email, date, coerce, or a union of those",
            ),
          )
        }
        check_placement(field, location + "." + name, true, false)
      }
    }
  }
  for (name, _) in fields {
    if !pattern.param_names().contains(name) {
      raise DeclarationRaised(
        decl_error(
          "unknown_param_field",
          location,
          "params field \{name} is not a path param of \{pattern.source()}",
          "remove the field or add the param to the path",
        ),
      )
    }
  }
  ()
}

///|
/// Query, headers, and body schemas must be object schemas when the
/// input position is a field set; a JSON body may be any shape.
fn check_object_schema(
  schema : @validation.Schema,
  location : String,
) -> Unit raise DeclarationRaised {
  check_described(schema, location)
  match object_fields(schema) {
    Some(_) => ()
    None =>
      raise DeclarationRaised(
        decl_error(
          "invalid_input_schema", location, "the schema is not an object schema",
          "declare this input position as an object schema with named fields",
        ),
      )
  }
}

///|
fn find_field(
  fields : Array[(String, @validation.Schema)],
  name : String,
) -> (String, @validation.Schema)? {
  for field in fields {
    if field.0 == name {
      return Some(field)
    }
  }
  None
}
