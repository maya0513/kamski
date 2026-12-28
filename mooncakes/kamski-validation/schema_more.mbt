///|
/// File, reference, undescribed, and custom schema constructors.
pub fn file_schema(
  max_size? : Int64,
  types? : Array[String],
) -> Result[Schema, DeclarationError] {
  check_file_constraints("file schema", max_size, types).map(fn(c) {
    Schema::File(c)
  })
}

///|
pub fn reference_schema(
  collection : String,
) -> Result[Schema, DeclarationError] {
  if collection.is_empty() {
    return Err(
      decl_error(
        "invalid_constraint", "reference schema", "collection name must not be empty",
        "name the referenced collection",
      ),
    )
  }
  Ok(Schema::Reference(collection))
}

///|
/// Wraps a schema so the composite loses its description (SPEC V-02).
/// Validation behavior is unchanged.
pub fn undescribed_schema(inner : Schema) -> Schema {
  Schema::Undescribed(inner)
}

///|
/// A hand-written validator. It has no description, so any composite
/// containing it loses description as a whole (SPEC V-02).
pub fn custom_schema(
  validate : (@json.Json) -> Result[@json.Json, Array[Issue]],
) -> Schema {
  Schema::Custom(validate)
}
