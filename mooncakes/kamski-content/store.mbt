///|
/// Entries and the content store (SPEC CT-02..CT-04). Identity is
/// (collection, locale, id). Construction checks, in order: duplicate
/// collection names, reference target collections, then per entry the
/// known collection, slug id, locale rules, kind match, duplicates,
/// and schema validation, and finally that every reference points at
/// an existing entry. Reading never fails on shape after that.
pub(all) struct EntryInput {
  collection : String
  id : String
  locale : String?
  data : @json.Json
  body : String?
}

///|
pub fn entry_input(
  collection~ : String,
  id~ : String,
  locale~ : String? = None,
  data~ : @json.Json,
  body~ : String? = None,
) -> EntryInput {
  { collection, id, locale, data: @validation.clone_json(data), body, }
}

///|
pub struct Entry {
  collection : String
  id : String
  locale : String?
  data : @json.Json
  body : String?
  draft : Bool
  allow_raw_html : Bool
  html_cache : @ref.Ref[String?]
}

///|
pub fn Entry::collection(self : Entry) -> String {
  self.collection
}

///|
pub fn Entry::id(self : Entry) -> String {
  self.id
}

///|
pub fn Entry::locale(self : Entry) -> String? {
  self.locale
}

///|
pub fn Entry::data(self : Entry) -> @json.Json {
  @validation.clone_json(self.data)
}

///|
pub fn Entry::body(self : Entry) -> String? {
  self.body
}

///|
pub fn Entry::is_draft(self : Entry) -> Bool {
  self.draft
}

///|
/// The rendered body HTML, rendered on first access and cached
/// (CT-05). A data entry has no body and no HTML.
pub fn Entry::html(self : Entry) -> String? {
  match self.body {
    None => None
    Some(body) =>
      match self.html_cache.val {
        Some(html) => Some(html)
        None => {
          let html = render_markdown(body, allow_raw_html=self.allow_raw_html)
          self.html_cache.val = Some(html)
          Some(html)
        }
      }
  }
}

///|
pub struct ContentStore {
  collections : Array[CollectionDecl]
  entries : Array[Entry]
  default_locale : String?
}

///|
fn entry_order(a : Entry, b : Entry) -> Int32 {
  if a.id != b.id {
    return if a.id < b.id { -1 } else { 1 }
  }
  match (a.locale, b.locale) {
    (None, None) => 0
    (None, Some(_)) => -1
    (Some(_), None) => 1
    (Some(x), Some(y)) => if x < y { -1 } else if x > y { 1 } else { 0 }
  }
}

///|
fn sort_entries(entries : Array[Entry]) -> Array[Entry] {
  let sorted = entries.copy()
  // Insertion sort: entry counts are build-time scale, and a stable
  // simple sort keeps the declared order obvious.
  let mut i = 1
  while i < sorted.length() {
    let mut j = i
    while j > 0 && entry_order(sorted[j - 1], sorted[j]) > 0 {
      let tmp = sorted[j - 1]
      sorted[j - 1] = sorted[j]
      sorted[j] = tmp
      j -= 1
    }
    i += 1
  }
  sorted
}

///|
/// Builds the store, checking everything CT-02 lists and reporting
/// every problem in check order.
pub fn content_store(
  collections~ : Array[CollectionDecl],
  entries~ : Array[EntryInput],
  default_locale~ : String? = None,
) -> Result[ContentStore, @validation.DeclarationError] {
  let problems : Array[String] = []
  let default_locale = match default_locale {
    Some(tag) =>
      match @i18n.Locale::parse(tag) {
        Ok(locale) => Some(locale.to_string())
        Err(error) => return Err(error)
      }
    None => None
  }
  let seen_collections : Array[String] = []
  for decl in collections {
    if seen_collections.contains(decl.name) {
      problems.push("collection \{decl.name} is declared twice")
    }
    seen_collections.push(decl.name)
  }
  for decl in collections {
    for reference in decl.references {
      if !seen_collections.contains(reference.collection) {
        problems.push(
          "collection \{decl.name} field \{reference.field} references unknown collection \{reference.collection}",
        )
      }
    }
  }
  let built : Array[Entry] = []
  let identities : Array[String] = []
  for input in entries {
    let decl = find_in(collections, fn(candidate) {
      candidate.name == input.collection
    })
    let decl = match decl {
      Some(decl) => decl
      None => {
        problems.push(
          "entry \{input.id} names unknown collection \{input.collection}",
        )
        continue
      }
    }
    if !is_slug(input.id) {
      problems.push(
        "entry id \{input.id} in collection \{decl.name} is not a slug",
      )
      continue
    }
    let locale = match input.locale {
      None => None
      Some(tag) =>
        match @i18n.Locale::parse(tag) {
          Err(error) => {
            problems.push("entry \{decl.name}/\{input.id}: \{error.cause}")
            continue
          }
          Ok(parsed) => {
            let canonical = parsed.to_string()
            if canonical != tag {
              problems.push(
                "entry \{decl.name}/\{input.id} locale \{tag} is not in canonical form \{canonical}",
              )
              continue
            }
            if !decl.locales.is_empty() && !decl.locales.contains(canonical) {
              problems.push(
                "entry \{decl.name}/\{input.id} locale \{canonical} is not declared for collection \{decl.name}",
              )
              continue
            }
            Some(canonical)
          }
        }
    }
    match (decl.kind, input.body) {
      (ContentCollection, None) => {
        problems.push(
          "entry \{decl.name}/\{input.id} has no body, but \{decl.name} is a content collection",
        )
        continue
      }
      (DataCollection, Some(_)) => {
        problems.push(
          "entry \{decl.name}/\{input.id} has a body, but \{decl.name} is a data collection",
        )
        continue
      }
      _ => ()
    }
    let identity = decl.name +
      "\u{0}" +
      locale.unwrap_or("") +
      "\u{0}" +
      input.id
    if identities.contains(identity) {
      let locale_label = locale.unwrap_or("no locale")
      problems.push(
        "entry \{decl.name}/\{input.id} (\{locale_label}) is declared twice",
      )
      continue
    }
    identities.push(identity)
    let data = match decl.schema.validate(input.data) {
      Ok(data) => data
      Err(issues) => {
        for issue in issues {
          let path = issue.path
            .map(fn(segment) { segment.to_json().stringify() })
            .join(".")
          problems.push(
            "entry \{decl.name}/\{input.id}: \{issue.code} at \{path}",
          )
        }
        continue
      }
    }
    let draft = match decl.draft_field {
      Some(field) =>
        match @validation.json_field(data, field) {
          Some(@json.Json::True) => true
          _ => false
        }
      None => false
    }
    built.push({
      collection: decl.name,
      id: input.id,
      locale,
      data,
      body: input.body,
      draft,
      allow_raw_html: decl.allow_raw_html,
      html_cache: @ref.Ref(None),
    })
  }
  // Finally, every reference must point at an existing entry in the
  // referencing entry's locale pool (CT-03).
  for entry in built {
    let decl = find_in(collections, fn(candidate) {
      candidate.name == entry.collection
    }).unwrap()
    for reference in decl.references {
      let ids = reference_ids(entry, reference)
      for target_id in ids {
        if !reference_resolves(
            built, default_locale, entry, reference, target_id,
          ) {
          problems.push(
            "entry \{entry.collection}/\{entry.id} field \{reference.field} references missing \{reference.collection}/\{target_id}",
          )
        }
      }
    }
  }
  if !problems.is_empty() {
    return Err(
      decl_error(
        "invalid_content",
        "content store",
        problems.join("; "),
        "fix every listed entry or declaration",
      ),
    )
  }
  Ok({ collections: collections.copy(), entries: built, default_locale, })
}

///|
fn reference_ids(entry : Entry, reference : ReferenceField) -> Array[String] {
  match @validation.json_field(entry.data, reference.field) {
    Some(@json.Json::String(id)) => [id]
    Some(@json.Json::Array(items)) =>
      items.filter_map(fn(item) {
        match item {
          @json.Json::String(id) => Some(id)
          _ => None
        }
      })
    _ => []
  }
}

///|
/// The locale pool a reference resolves in: the locale-less version,
/// the referencing entry's locale, or the default locale (CT-03).
fn reference_resolves(
  entries : Array[Entry],
  default_locale : String?,
  from : Entry,
  reference : ReferenceField,
  target_id : String,
) -> Bool {
  entries.any(fn(candidate) {
    candidate.collection == reference.collection &&
    candidate.id == target_id &&
    (
      candidate.locale is None ||
      candidate.locale == from.locale ||
      candidate.locale == default_locale
    )
  })
}
