///|
/// Deterministic substring search over declared fields (SPEC CT-06).
/// Ranking skeleton: matched term count, then phrase match, then
/// score, then id, then locale with locale-less first. Score weights
/// earlier declared fields more heavily and counts occurrences; the
/// coefficients are this implementation's, and only the skeleton is
/// shared with other kamski implementations. Drafts stay in results
/// with is_draft set. A Japanese query without spaces is one term.
pub(all) struct SearchHit {
  entry : Entry
  score : Int32
  matched_terms : Int32
  phrase_match : Bool
}

///|
fn field_text(entry : Entry, field : String) -> String {
  if field == "body" {
    return entry.body.unwrap_or("")
  }
  match @validation.json_field(entry.data, field) {
    Some(@json.Json::String(text)) => text
    Some(@json.Json::Array(items)) =>
      items
        .filter_map(fn(item) {
          match item {
            @json.Json::String(text) => Some(text)
            _ => None
          }
        })
        .join(" ")
    _ => ""
  }
}

///|
/// The locale-selected pool for a collection: one version per id,
/// chosen as in get (CT-04).
fn selected_pool(
  store : ContentStore,
  collection : String,
  locale : String?,
) -> Array[Entry] {
  let all = sort_entries(
    store.entries.filter(fn(entry) { entry.collection == collection }),
  )
  let ids : Array[String] = []
  for entry in all {
    if !ids.contains(entry.id) {
      ids.push(entry.id)
    }
  }
  let pool : Array[Entry] = []
  for id in ids {
    match store.get(collection, id, locale~) {
      Ok(Some(entry)) => pool.push(entry)
      _ => ()
    }
  }
  pool
}

///|
pub fn ContentStore::search(
  self : ContentStore,
  collection : String,
  query : String,
  locale~ : String? = None,
) -> Result[Array[SearchHit], @validation.DeclarationError] {
  let decl = match self.decl(collection) {
    Ok(decl) => decl
    Err(error) => return Err(error)
  }
  if decl.search_fields.is_empty() {
    return Err(
      decl_error(
        "search_not_declared",
        "collection \{decl.name}",
        "collection \{decl.name} declares no search fields",
        "declare search_fields on the collection to search it",
      ),
    )
  }
  let trimmed = trim_ws(query)
  if trimmed.is_empty() {
    return Ok([])
  }
  let terms = split_char(trimmed, ' ')
    .map(trim_ws)
    .filter(fn(term) { !term.is_empty() })
    .map(fn(term) { term.to_lower() })
  let phrase = trimmed.to_lower()
  let hits : Array[SearchHit] = []
  for entry in selected_pool(self, collection, locale) {
    let texts = decl.search_fields.map(fn(field) {
      field_text(entry, field).to_lower()
    })
    let mut matched = 0
    let mut score = 0
    for term in terms {
      let mut term_found = false
      for index, text in texts {
        let occurrences = count_occurrences(text, term)
        if occurrences > 0 {
          term_found = true
          let weight = decl.search_fields.length() - index
          score += occurrences * weight * weight
        }
      }
      if term_found {
        matched += 1
      }
    }
    if matched == 0 {
      continue
    }
    let phrase_match = terms.length() > 1 &&
      texts.any(fn(text) { text.contains(phrase) })
    hits.push({ entry, score, matched_terms: matched, phrase_match, })
  }
  // Insertion sort by the ranking skeleton.
  let mut i = 1
  while i < hits.length() {
    let mut j = i
    while j > 0 && hit_order(hits[j - 1], hits[j]) > 0 {
      let tmp = hits[j - 1]
      hits[j - 1] = hits[j]
      hits[j] = tmp
      j -= 1
    }
    i += 1
  }
  Ok(hits)
}

///|
fn hit_order(a : SearchHit, b : SearchHit) -> Int32 {
  if a.matched_terms != b.matched_terms {
    return if a.matched_terms > b.matched_terms { -1 } else { 1 }
  }
  if a.phrase_match != b.phrase_match {
    return if a.phrase_match { -1 } else { 1 }
  }
  if a.score != b.score {
    return if a.score > b.score { -1 } else { 1 }
  }
  entry_order(a.entry, b.entry)
}
