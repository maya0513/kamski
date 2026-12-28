///|
/// The page cache runtime seam (SPEC F-22, F-36). The frontend owns
/// the cache rules — bypass, storage eligibility, vary keys, Age —
/// and a backend owns storage with tag generations. The runtime
/// package adapts the stores PageCacheStore behind this seam; a
/// memory backend here serves tests and single-process apps with the
/// same generation semantics.
pub(all) struct CachedPage {
  status : Int32
  headers : Array[(String, String)]
  body : Bytes
  stored_at_ms : Int64
  ttl_ms : Int64
  tags : Array[String]
}

///|
/// A tag-generation snapshot taken before rendering, so a bump
/// during rendering makes the stored entry stale at once (S-09).
pub(all) struct CacheSnapshot {
  epoch : Int64
  generations : Array[(String, Int64)]
}

///|
pub(open) trait PageCacheBackend {
  async fn snapshot(Self, Array[String]) -> Result[CacheSnapshot, String]
  async fn get(Self, String, Int64) -> Result[CachedPage?, String]
  async fn put(
    Self,
    String,
    CachedPage,
    CacheSnapshot,
    Int64,
  ) -> Result[Bool, String]
  async fn bump(Self, String) -> Result[Unit, String]
}

///|
struct MemoryCacheState {
  entries : Array[(String, CachedPage, CacheSnapshot)]
  generations : Array[(String, Int64)]
  mut epoch : Int64
}

///|
pub struct MemoryPageCache {
  state : @ref.Ref[MemoryCacheState]
  max_tracked_tags : Int32
}

///|
pub fn memory_page_cache(
  max_tracked_tags~ : Int32 = 1024,
) -> Result[MemoryPageCache, @validation.DeclarationError] {
  if max_tracked_tags <= 0 {
    return Err(
      decl_error(
        "invalid_page_cache",
        "page cache",
        "max_tracked_tags \{max_tracked_tags} is not positive",
        "declare a positive tracked-tag cap",
      ),
    )
  }
  Ok({
    state: @ref.Ref({ entries: [], generations: [], epoch: 0L }),
    max_tracked_tags,
  })
}

///|
fn MemoryPageCache::register_tag(
  self : MemoryPageCache,
  tag : String,
) -> Int64 {
  let state = self.state.val
  match find_in(state.generations, fn(entry) { entry.0 == tag }) {
    Some(entry) => entry.1
    None => {
      if state.generations.length() >= self.max_tracked_tags {
        // Cap exceeded: reset the epoch, staling every entry (S-09).
        state.epoch += 1L
        state.generations.clear()
      }
      state.generations.push((tag, 0L))
      0L
    }
  }
}

///|
pub impl PageCacheBackend for MemoryPageCache with snapshot(
  self,
  tags,
) {
  let generations = tags.map(fn(tag) { (tag, self.register_tag(tag)) })
  Ok({ epoch: self.state.val.epoch, generations, })
}

///|
pub impl PageCacheBackend for MemoryPageCache with get(self, key, now_ms) {
  let state = self.state.val
  let found = find_in(state.entries, fn(entry) { entry.0 == key })
  match found {
    None => Ok(None)
    Some((_, page, snapshot)) => {
      let expired = now_ms >= page.stored_at_ms + page.ttl_ms
      let stale = snapshot.epoch != state.epoch ||
        snapshot.generations.any(fn(generation) {
          match
            find_in(state.generations, fn(entry) {
              entry.0 == generation.0
            }) {
            Some(current) => current.1 != generation.1
            None => true
          }
        })
      if expired || stale {
        state.entries.retain(fn(entry) { entry.0 != key })
        Ok(None)
      } else {
        Ok(Some(page))
      }
    }
  }
}

///|
pub impl PageCacheBackend for MemoryPageCache with put(
  self,
  key,
  page,
  snapshot,
  _now_ms,
) {
  let state = self.state.val
  state.entries.retain(fn(entry) { entry.0 != key })
  state.entries.push((key, page, snapshot))
  Ok(true)
}

///|
pub impl PageCacheBackend for MemoryPageCache with bump(self, tag) {
  let state = self.state.val
  let generation = self.register_tag(tag)
  let index = state.generations
    .mapi(fn(index, entry) { (index, entry) })
    .filter(fn(pair) { pair.1.0 == tag })
    .first_or_none()
    .unwrap()
    .0
  state.generations[index] = (tag, generation + 1L)
  Ok(())
}

///|
/// Whether a request bypasses the page cache entirely, decided
/// before lookup (F-22): non-GET/HEAD, a query string, cookie or
/// authorization headers, or cache-control no-cache/no-store.
fn cache_bypassed(request : @core.Request) -> Bool {
  if request.method != @core.Method::Get &&
    request.method != @core.Method::Head {
    return true
  }
  if !request.query.is_empty() {
    return true
  }
  if request.headers.get("cookie") is Some(_) ||
    request.headers.get("authorization") is Some(_) {
    return true
  }
  match request.headers.get("cache-control") {
    Some(value) => {
      let lowered = value.to_lower()
      lowered.contains("no-cache") || lowered.contains("no-store")
    }
    None => false
  }
}

///|
/// Whether a rendered response may be stored: 200, no set-cookie,
/// no no-store/private cache-control, and no CSP nonce — a nonce
/// response is per-request and storing it would replay one reader's
/// nonce to the next (F-36).
fn cache_storable(response : @core.Response, has_nonce : Bool) -> Bool {
  if has_nonce || response.status != 200 {
    return false
  }
  if response.headers.get("set-cookie") is Some(_) {
    return false
  }
  match response.headers.get("cache-control") {
    Some(value) => {
      let lowered = value.to_lower()
      !lowered.contains("no-store") && !lowered.contains("private")
    }
    None => true
  }
}

///|
/// The cache key: path plus vary header values, with a missing
/// header distinguished from an empty one.
fn cache_key(
  path : String,
  vary : Array[String],
  headers : @core.Headers,
) -> String {
  let parts : Array[String] = [path]
  for name in vary {
    match headers.get(name) {
      Some(value) => parts.push(name + "=" + value)
      None => parts.push(name + "=\u{0}missing")
    }
  }
  parts.join("\n")
}
