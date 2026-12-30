///|
/// The content manifest (SPEC CT-07): the build-to-runtime hand-off
/// form `{version: 1, entries: [{collection, id, locale, data,
/// body}]}` ordered by (collection, locale, id) with locale-less
/// first. Declarations are re-supplied as code on restore and every
/// entry is revalidated; unknown keys and other versions are refused.
fn manifest_entry_order(a : Entry, b : Entry) -> Int32 {
  if a.collection != b.collection {
    return if a.collection < b.collection { -1 } else { 1 }
  }
  match (a.locale, b.locale) {
    (None, Some(_)) => -1
    (Some(_), None) => 1
    (Some(x), Some(y)) if x != y => if x < y { -1 } else { 1 }
    _ => if a.id != b.id { if a.id < b.id { -1 } else { 1 } } else { 0 }
  }
}

///|
pub fn ContentStore::to_manifest(self : ContentStore) -> @json.Json {
  let ordered = self.entries.copy()
  let mut i = 1
  while i < ordered.length() {
    let mut j = i
    while j > 0 && manifest_entry_order(ordered[j - 1], ordered[j]) > 0 {
      let tmp = ordered[j - 1]
      ordered[j - 1] = ordered[j]
      ordered[j] = tmp
      j -= 1
    }
    i += 1
  }
  @validation.json_object([
    ("version", @json.Json::number(1.0)),
    (
      "entries",
      @json.Json::array(
        ordered.map(fn(entry) {
          @validation.json_object([
            ("collection", @json.Json::string(entry.collection)),
            ("id", @json.Json::string(entry.id)),
            (
              "locale",
              match entry.locale {
                Some(locale) => @json.Json::string(locale)
                None => @json.Json::null()
              },
            ),
            ("data", @validation.clone_json(entry.data)),
            (
              "body",
              match entry.body {
                Some(body) => @json.Json::string(body)
                None => @json.Json::null()
              },
            ),
          ])
        }),
      ),
    ),
  ])
}

///|
fn manifest_error(cause : String) -> @validation.DeclarationError {
  decl_error(
    "invalid_manifest", "content manifest", cause, "regenerate the manifest from the content store",
  )
}

///|
/// Restores a store from a manifest, revalidating every entry
/// against the re-supplied declarations.
pub fn content_store_from_manifest(
  collections~ : Array[CollectionDecl],
  manifest~ : @json.Json,
  default_locale~ : String? = None,
) -> Result[ContentStore, @validation.DeclarationError] {
  let fields = match manifest {
    @json.Json::Object(fields) => fields
    _ => return Err(manifest_error("the manifest is not an object"))
  }
  for key, _ in fields {
    if key != "version" && key != "entries" {
      return Err(manifest_error("unknown manifest key \{key}"))
    }
  }
  match @validation.json_field(manifest, "version") {
    Some(@json.Json::Number(version, ..)) =>
      if version != 1.0 {
        return Err(
          manifest_error("manifest version \{version} is not supported"),
        )
      }
    _ => return Err(manifest_error("the manifest has no numeric version"))
  }
  let raw_entries = match @validation.json_field(manifest, "entries") {
    Some(@json.Json::Array(items)) => items
    _ => return Err(manifest_error("the manifest entries are not an array"))
  }
  let inputs : Array[EntryInput] = []
  for raw in raw_entries {
    let entry_fields = match raw {
      @json.Json::Object(fields) => fields
      _ => return Err(manifest_error("a manifest entry is not an object"))
    }
    for key, _ in entry_fields {
      if !["collection", "id", "locale", "data", "body"].contains(key) {
        return Err(manifest_error("unknown manifest entry key \{key}"))
      }
    }
    let collection_name = json_string(@validation.json_field(raw, "collection"))
    let id = json_string(@validation.json_field(raw, "id"))
    let (collection_name, id) = match (collection_name, id) {
      (Some(name), Some(id)) => (name, id)
      _ =>
        return Err(
          manifest_error("a manifest entry lacks a collection or id string"),
        )
    }
    let locale = match @validation.json_field(raw, "locale") {
      Some(@json.Json::String(tag)) => Some(tag)
      Some(@json.Json::Null) => None
      _ =>
        return Err(
          manifest_error("a manifest entry locale is not a string or null"),
        )
    }
    let body = match @validation.json_field(raw, "body") {
      Some(@json.Json::String(text)) => Some(text)
      Some(@json.Json::Null) => None
      _ =>
        return Err(
          manifest_error("a manifest entry body is not a string or null"),
        )
    }
    let data = match @validation.json_field(raw, "data") {
      Some(data) => data
      None => return Err(manifest_error("a manifest entry has no data"))
    }
    inputs.push(
      entry_input(collection=collection_name, id~, locale~, data~, body~),
    )
  }
  content_store(collections~, entries=inputs, default_locale~)
}

///|
/// Embedded size accounting (CT-07): manifest bytes per collection
/// and in total.
pub fn ContentStore::embedded_sizes(
  self : ContentStore,
) -> (Int64, Array[(String, Int64)]) {
  let per_collection : Array[(String, Int64)] = []
  let mut total = 0L
  for decl in self.collections {
    let entries = self.entries.filter(fn(entry) {
      entry.collection == decl.name
    })
    let bytes = entries.fold(init=0L, fn(sum, entry) {
      let json = @validation.json_object([
        ("collection", @json.Json::string(entry.collection)),
        ("id", @json.Json::string(entry.id)),
        ("data", entry.data),
        (
          "body",
          match entry.body {
            Some(body) => @json.Json::string(body)
            None => @json.Json::null()
          },
        ),
      ])
      sum + @utf8.encode(json.stringify()).length().to_int64()
    })
    per_collection.push((decl.name, bytes))
    total += bytes
  }
  (total, per_collection)
}

///|
/// Size warnings: a server collection over 512 KiB (naming the
/// largest) and a bundle over 1 MiB. Where warnings go is the build
/// layer's choice; the thresholds and names are owned here.
pub fn ContentStore::size_warnings(self : ContentStore) -> Array[String] {
  let (total, per_collection) = self.embedded_sizes()
  let warnings : Array[String] = []
  let mut largest : (String, Int64)? = None
  for decl in self.collections {
    if decl.runtime != ServerRuntime {
      continue
    }
    match find_in(per_collection, fn(entry) { entry.0 == decl.name }) {
      Some((name, bytes)) =>
        match largest {
          Some((_, largest_bytes)) if largest_bytes >= bytes => ()
          _ => largest = Some((name, bytes))
        }
      None => ()
    }
  }
  match largest {
    Some((name, bytes)) if bytes > 512L * 1024L =>
      warnings.push(
        "server collection \{name} embeds \{bytes} bytes, over the 512 KiB warning threshold",
      )
    _ => ()
  }
  if total > 1024L * 1024L {
    warnings.push(
      "the content bundle embeds \{total} bytes, over the 1 MiB warning threshold",
    )
  }
  warnings
}
