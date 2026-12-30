///|
/// Collection declarations (SPEC CT-01). The declaration is the whole
/// truth about a collection: its kind, trust, runtime, directory,
/// schema, search and draft fields, and locales. Runtime placement is
/// never inferred from a module graph; reading a build collection at
/// request time is an error naming the declaration.
#derive(Eq, Debug)
pub(all) enum CollectionKind {
  /// Entries carry a markdown body.
  ContentCollection
  /// Entries are data only, with no body.
  DataCollection
}

///|
#derive(Eq, Debug)
pub(all) enum CollectionRuntime {
  /// Available while building (static generation, feeds).
  BuildRuntime
  /// Available while serving requests.
  ServerRuntime
}

///|
#derive(Eq, Debug)
pub(all) enum ContentTrust {
  /// The author wrote this markdown (CT-05).
  AuthorTrust
  /// Markdown from anyone else; not renderable by this package.
  UntrustedTrust
}

///|
/// One reference field derived from the schema declaration (CT-03).
pub(all) struct ReferenceField {
  field : String
  collection : String
  is_list : Bool
  optional : Bool
}

///|
pub struct CollectionDecl {
  name : String
  kind : CollectionKind
  runtime : CollectionRuntime
  dir : String
  schema : @validation.Schema
  search_fields : Array[String]
  draft_field : String?
  locales : Array[String]
  allow_raw_html : Bool
  references : Array[ReferenceField]
}

///|
fn description_kind(description : @json.Json) -> String? {
  json_string(@validation.json_field(description, "kind"))
}

///|
fn object_fields(description : @json.Json) -> Array[(String, @json.Json)]? {
  if description_kind(description) != Some("object") {
    return None
  }
  match @validation.json_field(description, "fields") {
    Some(@json.Json::Array(fields)) => {
      let pairs : Array[(String, @json.Json)] = []
      for field in fields {
        match
          (
            json_string(@validation.json_field(field, "name")),
            @validation.json_field(field, "schema"),
          ) {
          (Some(name), Some(schema)) => pairs.push((name, schema))
          _ => return None
        }
      }
      Some(pairs)
    }
    _ => None
  }
}

///|
/// Derives reference fields from the schema description. References
/// nested where resolution cannot reach them (inside a nested object
/// or a union) are declaration errors, not silently unresolved ids.
fn derive_references(
  collection_name : String,
  schema : @validation.Schema,
) -> Result[Array[ReferenceField], @validation.DeclarationError] {
  let description = match schema.description() {
    Some(description) => description
    None =>
      return Err(
        decl_error(
          "invalid_collection",
          "collection \{collection_name}",
          "the schema has no description, so its reference fields cannot be derived",
          "declare the schema with described kinds",
        ),
      )
  }
  let fields = match object_fields(description) {
    Some(fields) => fields
    None =>
      return Err(
        decl_error(
          "invalid_collection",
          "collection \{collection_name}",
          "the entry schema is not an object schema",
          "declare entry data as an object schema",
        ),
      )
  }
  let references : Array[ReferenceField] = []
  for (field, field_schema) in fields {
    match reference_shape(field_schema) {
      Some((target, is_list, optional)) =>
        references.push({ field, collection: target, is_list, optional, })
      None =>
        if contains_reference(field_schema) {
          return Err(
            decl_error(
              "invalid_collection",
              "collection \{collection_name}",
              "field \{field} nests a reference where resolution cannot reach it",
              "declare references as a field, an optional field, or a list field",
            ),
          )
        }
    }
  }
  Ok(references)
}

///|
fn reference_shape(description : @json.Json) -> (String, Bool, Bool)? {
  match description_kind(description) {
    Some("reference") =>
      json_string(@validation.json_field(description, "collection")).map(fn(
        target,
      ) {
        (target, false, false)
      })
    Some("optional") =>
      match @validation.json_field(description, "inner") {
        Some(inner) =>
          reference_shape(inner).map(fn(shape) { (shape.0, shape.1, true) })
        None => None
      }
    Some("array") =>
      match @validation.json_field(description, "items") {
        Some(items) =>
          if description_kind(items) == Some("reference") {
            json_string(@validation.json_field(items, "collection")).map(fn(
              target,
            ) {
              (target, true, false)
            })
          } else {
            None
          }
        None => None
      }
    _ => None
  }
}

///|
fn contains_reference(description : @json.Json) -> Bool {
  match description {
    @json.Json::Object(_) => {
      if description_kind(description) == Some("reference") {
        return true
      }
      match description {
        @json.Json::Object(fields) => {
          for _, value in fields {
            if contains_reference(value) {
              return true
            }
          }
          false
        }
        _ => false
      }
    }
    @json.Json::Array(items) => items.any(contains_reference)
    _ => false
  }
}

///|
/// Declares a collection. Markdown collections must declare author
/// trust; search fields must name the body or a schema field; the
/// draft field must be a boolean field.
pub fn collection(
  name~ : String,
  kind~ : CollectionKind,
  runtime~ : CollectionRuntime,
  dir~ : String,
  schema~ : @validation.Schema,
  search_fields~ : Array[String] = [],
  draft_field~ : String? = None,
  locales~ : Array[String] = [],
  trust~ : ContentTrust = AuthorTrust,
  allow_raw_html~ : Bool = false,
) -> Result[CollectionDecl, @validation.DeclarationError] {
  let location = "collection \{name}"
  if !is_slug(name) {
    return Err(
      decl_error(
        "invalid_collection",
        location,
        "collection name \{name} is not a slug",
        "name the collection with lowercase words joined by hyphens",
      ),
    )
  }
  if dir.is_empty() || dir.contains("..") || dir.any(fn(c) { c.is_control() }) {
    return Err(
      decl_error(
        "invalid_collection",
        location,
        "directory \{dir} is not a usable relative directory",
        "declare the content directory, like content/posts",
      ),
    )
  }
  if kind == ContentCollection && trust != AuthorTrust {
    return Err(
      decl_error(
        "invalid_collection", location, "markdown is rendered only for author-trusted content",
        "declare trust as author, or keep untrusted markdown out of content collections",
      ),
    )
  }
  if kind == DataCollection && allow_raw_html {
    return Err(
      decl_error(
        "invalid_collection", location, "allow_raw_html is inert on a data collection, which has no body",
        "remove allow_raw_html or make this a content collection",
      ),
    )
  }
  let references = match derive_references(name, schema) {
    Ok(references) => references
    Err(error) => return Err(error)
  }
  let fields = object_fields(schema.description().unwrap()).unwrap()
  let seen_search : Array[String] = []
  for field in search_fields {
    if seen_search.contains(field) {
      return Err(
        decl_error(
          "invalid_collection",
          location,
          "search field \{field} is declared twice",
          "declare each search field once",
        ),
      )
    }
    seen_search.push(field)
    if field == "body" {
      if kind != ContentCollection {
        return Err(
          decl_error(
            "invalid_collection", location, "search field body names a body this data collection does not have",
            "search a schema field instead",
          ),
        )
      }
    } else if !fields.any(fn(entry) { entry.0 == field }) {
      return Err(
        decl_error(
          "invalid_collection",
          location,
          "search field \{field} is not a schema field",
          "declare search fields from the schema, or body",
        ),
      )
    }
  }
  match draft_field {
    Some(field) =>
      match find_in(fields, fn(entry) { entry.0 == field }) {
        None =>
          return Err(
            decl_error(
              "invalid_collection",
              location,
              "draft field \{field} is not a schema field",
              "declare the draft field in the schema as a boolean",
            ),
          )
        Some((_, field_schema)) => {
          let inner = if description_kind(field_schema) == Some("optional") {
            @validation.json_field(field_schema, "inner").unwrap_or(
              field_schema,
            )
          } else {
            field_schema
          }
          if description_kind(inner) != Some("boolean") {
            return Err(
              decl_error(
                "invalid_collection",
                location,
                "draft field \{field} is not a boolean field",
                "declare the draft field as boolean or optional boolean",
              ),
            )
          }
        }
      }
    None => ()
  }
  let canonical_locales : Array[String] = []
  for tag in locales {
    match @i18n.Locale::parse(tag) {
      Err(error) => return Err(error)
      Ok(locale) => {
        let canonical = locale.to_string()
        if canonical_locales.contains(canonical) {
          return Err(
            decl_error(
              "invalid_collection",
              location,
              "locale \{canonical} is declared twice",
              "declare each locale once",
            ),
          )
        }
        canonical_locales.push(canonical)
      }
    }
  }
  Ok({
    name,
    kind,
    runtime,
    dir,
    schema,
    search_fields: search_fields.copy(),
    draft_field,
    locales: canonical_locales,
    allow_raw_html,
    references,
  })
}

///|
pub fn CollectionDecl::name(self : CollectionDecl) -> String {
  self.name
}

///|
pub fn CollectionDecl::kind(self : CollectionDecl) -> CollectionKind {
  self.kind
}

///|
pub fn CollectionDecl::runtime(self : CollectionDecl) -> CollectionRuntime {
  self.runtime
}

///|
pub fn CollectionDecl::references(
  self : CollectionDecl,
) -> Array[ReferenceField] {
  self.references.copy()
}
