///|
pub fn ContentStore::collections(
  self : ContentStore,
) -> Array[CollectionDecl] {
  self.collections.copy()
}

///|
fn ContentStore::decl(
  self : ContentStore,
  name : String,
) -> Result[CollectionDecl, @validation.DeclarationError] {
  match find_in(self.collections, fn(decl) { decl.name == name }) {
    Some(decl) => Ok(decl)
    None =>
      Err(
        decl_error(
          "unknown_collection",
          "content store",
          "collection \{name} is not declared",
          "declare the collection before reading it",
        ),
      )
  }
}

///|
/// All entries of a collection, ordered by id then locale with the
/// locale-less version first (CT-02). This is the build-time read;
/// request-time code uses entries_for_request.
pub fn ContentStore::entries(
  self : ContentStore,
  collection : String,
) -> Result[Array[Entry], @validation.DeclarationError] {
  match self.decl(collection) {
    Err(error) => Err(error)
    Ok(_) =>
      Ok(
        sort_entries(
          self.entries.filter(fn(entry) { entry.collection == collection }),
        ),
      )
  }
}

///|
/// The request-time read. A build collection read here is an error
/// naming the declaration (CT-01, TV-03), never an empty list.
pub fn ContentStore::entries_for_request(
  self : ContentStore,
  collection : String,
) -> Result[Array[Entry], @validation.DeclarationError] {
  match self.decl(collection) {
    Err(error) => Err(error)
    Ok(decl) =>
      if decl.runtime == BuildRuntime {
        Err(
          decl_error(
            "build_collection_at_request",
            "collection \{decl.name}",
            "collection \{decl.name} is declared build-runtime and cannot be read while serving a request",
            "declare runtime as server, or read it while building",
          ),
        )
      } else {
        self.entries(collection)
      }
  }
}

///|
/// One entry by id with locale selection (CT-04): the locale-less
/// version wins, then the requested locale, then the default locale.
/// With no requested locale, the default version, else the first
/// locale. No version in that set is None, not another locale's.
pub fn ContentStore::get(
  self : ContentStore,
  collection : String,
  id : String,
  locale~ : String? = None,
) -> Result[Entry?, @validation.DeclarationError] {
  match self.decl(collection) {
    Err(error) => Err(error)
    Ok(_) => {
      let versions = sort_entries(
        self.entries.filter(fn(entry) {
          entry.collection == collection && entry.id == id
        }),
      )
      if versions.is_empty() {
        return Ok(None)
      }
      let locale_less = find_in(versions, fn(entry) { entry.locale is None })
      match locale_less {
        Some(entry) => return Ok(Some(entry))
        None => ()
      }
      match locale {
        Some(tag) => {
          let wanted = match @i18n.Locale::parse(tag) {
            Ok(parsed) => parsed.to_string()
            Err(error) => return Err(error)
          }
          match
            find_in(versions, fn(entry) { entry.locale == Some(wanted) }) {
            Some(entry) => return Ok(Some(entry))
            None => ()
          }
          match self.default_locale {
            Some(fallback) =>
              Ok(
                find_in(versions, fn(entry) {
                  entry.locale == Some(fallback)
                }),
              )
            None => Ok(None)
          }
        }
        None =>
          match self.default_locale {
            Some(fallback) =>
              match
                find_in(versions, fn(entry) {
                  entry.locale == Some(fallback)
                }) {
                Some(entry) => Ok(Some(entry))
                None => Ok(Some(versions[0]))
              }
            None => Ok(Some(versions[0]))
          }
      }
    }
  }
}

///|
/// The request-time single read, with the same build-runtime refusal
/// as entries_for_request.
pub fn ContentStore::get_for_request(
  self : ContentStore,
  collection : String,
  id : String,
  locale~ : String? = None,
) -> Result[Entry?, @validation.DeclarationError] {
  match self.decl(collection) {
    Err(error) => Err(error)
    Ok(decl) =>
      if decl.runtime == BuildRuntime {
        Err(
          decl_error(
            "build_collection_at_request",
            "collection \{decl.name}",
            "collection \{decl.name} is declared build-runtime and cannot be read while serving a request",
            "declare runtime as server, or read it while building",
          ),
        )
      } else {
        self.get(collection, id, locale~)
      }
  }
}

///|
/// Resolves one reference field of an entry to its target entries, in
/// declared order. Construction proved the targets exist, so a
/// present id always resolves; a missing optional field resolves to
/// an empty list (CT-03).
pub fn ContentStore::resolve_reference(
  self : ContentStore,
  entry : Entry,
  field : String,
) -> Result[Array[Entry], @validation.DeclarationError] {
  let decl = match self.decl(entry.collection) {
    Ok(decl) => decl
    Err(error) => return Err(error)
  }
  let reference = match
    find_in(decl.references, fn(candidate) { candidate.field == field }) {
    Some(reference) => reference
    None =>
      return Err(
        decl_error(
          "unknown_reference_field",
          "collection \{decl.name}",
          "field \{field} is not a declared reference field",
          "resolve one of the schema's reference fields",
        ),
      )
  }
  let resolved : Array[Entry] = []
  for target_id in reference_ids(entry, reference) {
    // Pool preference mirrors selection: locale-less, then the
    // referencing locale, then the default.
    let candidates = self.entries.filter(fn(candidate) {
      candidate.collection == reference.collection && candidate.id == target_id
    })
    let chosen = match
      find_in(candidates, fn(candidate) { candidate.locale is None }) {
      Some(found) => Some(found)
      None =>
        match
          find_in(candidates, fn(candidate) {
            candidate.locale == entry.locale
          }) {
          Some(found) => Some(found)
          None =>
            find_in(candidates, fn(candidate) {
              candidate.locale == self.default_locale
            })
        }
    }
    match chosen {
      Some(found) => resolved.push(found)
      None =>
        return Err(
          decl_error(
            "missing_reference",
            "collection \{decl.name}",
            "reference \{reference.collection}/\{target_id} no longer resolves",
            "rebuild the content store",
          ),
        )
    }
  }
  Ok(resolved)
}
