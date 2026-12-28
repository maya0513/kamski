///|
/// Memory page cache implementation (SPEC S-09). Entries are stored
/// as JSON documents; an unreadable document is a miss and is
/// removed, never an error.
fn MemoryStore::register_tag(self : MemoryStore, tag : String) -> Int64 {
  let state = self.state.val
  match find_index(state.tag_generations, fn(e) { e.0 == tag }) {
    Some(i) => state.tag_generations[i].1
    None => {
      if state.tag_generations.length() >= self.max_tracked_tags {
        // Tracked-tag cap exceeded: reset the epoch so every stored
        // entry goes stale at once (S-09, SV-12).
        state.tag_epoch += 1L
        state.tag_generations.clear()
      }
      state.tag_generations.push((tag, 0L))
      0L
    }
  }
}

///|
fn MemoryStore::current_generation(self : MemoryStore, tag : String) -> Int64? {
  match find_index(self.state.val.tag_generations, fn(e) { e.0 == tag }) {
    Some(i) => Some(self.state.val.tag_generations[i].1)
    None => None
  }
}

///|
fn cache_entry_to_json(
  entry : PageCacheEntry,
  snapshot : TagSnapshot,
) -> @json.Json {
  @validation.json_object([
    ("key", @json.Json::string(entry.key)),
    ("status", @json.Json::number(entry.status.to_double())),
    (
      "headers",
      @json.Json::array(
        entry.headers
        .entries()
        .map(fn(h) {
          @json.Json::array([@json.Json::string(h.0), @json.Json::string(h.1)])
        }),
      ),
    ),
    ("body", @json.Json::array(body_json(entry.body))),
    ("storedAtMs", @json.Json::number(entry.stored_at_ms.to_double())),
    ("ttlMs", @json.Json::number(entry.ttl_ms.to_double())),
    ("tags", @json.Json::array(entry.tags.map(fn(t) { @json.Json::string(t) }))),
    ("epoch", @json.Json::number(snapshot.epoch.to_double())),
    (
      "generations",
      @json.Json::array(
        snapshot.generations.map(fn(g) {
          @json.Json::array([
            @json.Json::string(g.0),
            @json.Json::number(g.1.to_double()),
          ])
        }),
      ),
    ),
  ])
}

///|
fn body_json(body : Bytes) -> Array[@json.Json] {
  let out : Array[@json.Json] = []
  for byte in body {
    out.push(@json.Json::number(byte.to_int().to_double()))
  }
  out
}

///|
fn json_string_array(value : @json.Json?) -> Array[String]? {
  match value {
    Some(@json.Json::Array(items)) => {
      let out : Array[String] = []
      for item in items {
        match item {
          @json.Json::String(text) => out.push(text)
          _ => return None
        }
      }
      Some(out)
    }
    _ => None
  }
}

///|
fn cache_entry_from_json(raw : @json.Json) -> (PageCacheEntry, TagSnapshot)? {
  let key = match @validation.json_field(raw, "key") {
    Some(@json.Json::String(text)) => text
    _ => return None
  }
  let status = match json_int64(@validation.json_field(raw, "status")) {
    Some(n) => n.to_int()
    None => return None
  }
  let stored_at_ms = match
    json_int64(@validation.json_field(raw, "storedAtMs")) {
    Some(n) => n
    None => return None
  }
  let ttl_ms = match json_int64(@validation.json_field(raw, "ttlMs")) {
    Some(n) => n
    None => return None
  }
  let epoch = match json_int64(@validation.json_field(raw, "epoch")) {
    Some(n) => n
    None => return None
  }
  let tags = match json_string_array(@validation.json_field(raw, "tags")) {
    Some(tags) => tags
    None => return None
  }
  let headers : Array[(String, String)] = []
  match @validation.json_field(raw, "headers") {
    Some(@json.Json::Array(items)) =>
      for item in items {
        match item {
          @json.Json::Array(
            [@json.Json::String(name), @json.Json::String(value)],
          ) => headers.push((name, value))
          _ => return None
        }
      }
    _ => return None
  }
  let body_bytes : Array[Byte] = []
  match @validation.json_field(raw, "body") {
    Some(@json.Json::Array(items)) =>
      for item in items {
        match item {
          @json.Json::Number(n, ..) if n >= 0.0 && n <= 255.0 && n == n.trunc() =>
            body_bytes.push(n.to_int().to_byte())
          _ => return None
        }
      }
    _ => return None
  }
  let generations : Array[(String, Int64)] = []
  match @validation.json_field(raw, "generations") {
    Some(@json.Json::Array(items)) =>
      for item in items {
        match item {
          @json.Json::Array(
            [@json.Json::String(tag), @json.Json::Number(n, ..)],
          ) if n == n.trunc() => generations.push((tag, n.to_int64()))
          _ => return None
        }
      }
    _ => return None
  }
  Some(
    (
      {
        key,
        status,
        headers: @core.Headers::new(headers),
        body: Bytes::from_array(body_bytes[:]),
        stored_at_ms,
        ttl_ms,
        tags,
      },
      { epoch, generations, },
    ),
  )
}

///|
/// Test and migration seam, as with sessions: stores a raw cache
/// document. Reading an unreadable document is a miss (S-09).
pub fn MemoryStore::restore_raw_page_cache(
  self : MemoryStore,
  key : String,
  raw : @json.Json,
) -> Unit {
  let entries = self.state.val.page_cache
  match find_index(entries, fn(e) { e.0 == key }) {
    Some(i) => entries[i] = (key, @validation.clone_json(raw))
    None => {
      entries.push((key, @validation.clone_json(raw)))
      evict_oldest(entries, self.max_entries)
    }
  }
}

///|
pub impl PageCacheStore for MemoryStore with fn scope(_self) {
  Process
}

///|
pub impl PageCacheStore for MemoryStore with fn snapshot(self, tags) {
  let generations : Array[(String, Int64)] = []
  for tag in tags {
    if check_non_empty("tag", tag) is Some(e) {
      return Err(e)
    }
    if find_index(generations, fn(g) { g.0 == tag }) is None {
      generations.push((tag, self.register_tag(tag)))
    }
  }
  Ok({ epoch: self.state.val.tag_epoch, generations, })
}

///|
pub impl PageCacheStore for MemoryStore with fn put(
  self,
  entry,
  snapshot,
  _now_ms,
) {
  if check_non_empty("key", entry.key) is Some(e) {
    return Err(e)
  }
  if check_positive_ms("ttl_ms", entry.ttl_ms) is Some(e) {
    return Err(e)
  }
  for tag in entry.tags {
    if find_index(snapshot.generations, fn(g) { g.0 == tag }) is None {
      return Err(
        invalid(
          "snapshot",
          "snapshot has no generation for tag \{tag}",
          "snapshot every tag of the entry before rendering",
        ),
      )
    }
  }
  let entries = self.state.val.page_cache
  let raw = cache_entry_to_json(entry.clone(), snapshot)
  match find_index(entries, fn(e) { e.0 == entry.key }) {
    Some(i) => entries[i] = (entry.key, raw)
    None => {
      entries.push((entry.key, raw))
      evict_oldest(entries, self.max_entries)
    }
  }
  Ok(())
}

///|
pub impl PageCacheStore for MemoryStore with fn get(self, key, now_ms) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  let entries = self.state.val.page_cache
  match find_index(entries, fn(e) { e.0 == key }) {
    None => Ok(None)
    Some(i) =>
      match cache_entry_from_json(entries[i].1) {
        None => {
          ignore(entries.remove(i))
          Ok(None)
        }
        Some((entry, snapshot)) => {
          let expired = now_ms >= entry.stored_at_ms + entry.ttl_ms
          let epoch_stale = snapshot.epoch != self.state.val.tag_epoch
          let mut tag_stale = false
          for (tag, generation) in snapshot.generations {
            if self.current_generation(tag) != Some(generation) {
              tag_stale = true
            }
          }
          if expired || epoch_stale || tag_stale {
            ignore(entries.remove(i))
            Ok(None)
          } else {
            Ok(Some(entry.clone()))
          }
        }
      }
  }
}

///|
pub impl PageCacheStore for MemoryStore with fn bump_tag(self, tag) {
  if check_non_empty("tag", tag) is Some(e) {
    return Err(e)
  }
  let generation = self.register_tag(tag)
  let generations = self.state.val.tag_generations
  match find_index(generations, fn(e) { e.0 == tag }) {
    Some(i) => generations[i] = (tag, generation + 1L)
    None => ()
  }
  Ok(())
}

///|
pub impl PageCacheStore for MemoryStore with fn delete(self, key) {
  if check_non_empty("key", key) is Some(e) {
    return Err(e)
  }
  let entries = self.state.val.page_cache
  match find_index(entries, fn(e) { e.0 == key }) {
    None => Ok(false)
    Some(i) => {
      ignore(entries.remove(i))
      Ok(true)
    }
  }
}
