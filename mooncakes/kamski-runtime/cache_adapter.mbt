///|
/// The page cache store adapter (SPEC R-05). It connects the stores
/// PageCacheStore behind the frontend seam and owns the contract
/// difference: a store failure never becomes a hit or a stored
/// entry — get is a miss, put is false, and the failure is retained
/// for reporting. A failed tag bump is the dangerous direction, so
/// entries carrying that tag are not served again until a bump
/// succeeds. The adapter mirrors tag generations; a snapshot that
/// disagrees with the mirror is refused at put, which is
/// indistinguishable from a stale store. Bumping through this
/// adapter is the supported path: bumping the raw store directly
/// bypasses the mirror and the poison set, and entries may then be
/// served until their generations are next observed.
pub struct PageCacheAdapter {
  store : &@stores.PageCacheStore
  mirror : @ref.Ref[Array[(String, Int64)]]
  epoch : @ref.Ref[Int64]
  poisoned : @ref.Ref[Array[String]]
  failures : @ref.Ref[Array[String]]
}

///|
pub fn page_cache_adapter(
  store : &@stores.PageCacheStore,
) -> PageCacheAdapter {
  {
    store,
    mirror: @ref.Ref([]),
    epoch: @ref.Ref(0L),
    poisoned: @ref.Ref([]),
    failures: @ref.Ref([]),
  }
}

///|
pub fn PageCacheAdapter::scope(
  self : PageCacheAdapter,
) -> @stores.Scope {
  self.store.scope()
}

///|
/// Retained store failures, oldest first. Reading them does not
/// clear them; the operator decides when they are handled.
pub fn PageCacheAdapter::failures(
  self : PageCacheAdapter,
) -> Array[String] {
  self.failures.val.copy()
}

///|
pub fn PageCacheAdapter::clear_failures(
  self : PageCacheAdapter,
) -> Unit {
  self.failures.val.clear()
}

///|
fn PageCacheAdapter::retain(
  self : PageCacheAdapter,
  operation : String,
  error : @stores.StoreError,
) -> Unit {
  self.failures.val.push("\{operation}: \{error.message()}")
}

///|
fn PageCacheAdapter::mirror_set(
  self : PageCacheAdapter,
  tag : String,
  generation : Int64,
) -> Unit {
  let mirror = self.mirror.val
  let mut replaced = false
  for index, entry in mirror {
    if entry.0 == tag {
      mirror[index] = (tag, generation)
      replaced = true
    }
  }
  if !replaced {
    mirror.push((tag, generation))
  }
}

///|
pub impl @frontend.PageCacheBackend for PageCacheAdapter with snapshot(
  self,
  tags,
) {
  match self.store.snapshot(tags) {
    Ok(snapshot) => {
      self.epoch.val = snapshot.epoch
      for (tag, generation) in snapshot.generations {
        self.mirror_set(tag, generation)
      }
      Ok({
        epoch: snapshot.epoch,
        generations: snapshot.generations.copy(),
      })
    }
    Err(error) => {
      self.retain("page cache snapshot", error)
      Err(error.message())
    }
  }
}

///|
pub impl @frontend.PageCacheBackend for PageCacheAdapter with get(
  self,
  key,
  now_ms,
) {
  match self.store.get(key, now_ms) {
    Ok(Some(entry)) => {
      if entry.tags.any(fn(tag) { self.poisoned.val.contains(tag) }) {
        // A bump for one of these tags failed; serving this entry
        // could serve exactly what the bump meant to invalidate.
        Ok(None)
      } else {
        Ok(Some({
          status: entry.status,
          headers: entry.headers.entries(),
          body: entry.body,
          stored_at_ms: entry.stored_at_ms,
          ttl_ms: entry.ttl_ms,
          tags: entry.tags.copy(),
        }))
      }
    }
    Ok(None) => Ok(None)
    Err(error) => {
      self.retain("page cache get", error)
      Ok(None)
    }
  }
}

///|
pub impl @frontend.PageCacheBackend for PageCacheAdapter with put(
  self,
  key,
  page,
  snapshot,
  now_ms,
) {
  // A snapshot the mirror disagrees with is refused: the entry
  // would be stale on arrival, and saying so is the same outcome.
  if snapshot.epoch != self.epoch.val {
    return Ok(false)
  }
  for (tag, generation) in snapshot.generations {
    match find_in(self.mirror.val, fn(entry) { entry.0 == tag }) {
      Some(current) if current.1 != generation => return Ok(false)
      _ => ()
    }
  }
  let entry : @stores.PageCacheEntry = {
    key,
    status: page.status,
    headers: @core.Headers::new(page.headers),
    body: page.body,
    stored_at_ms: page.stored_at_ms,
    ttl_ms: page.ttl_ms,
    tags: page.tags.copy(),
  }
  let store_snapshot : @stores.TagSnapshot = {
    epoch: snapshot.epoch,
    generations: snapshot.generations.copy(),
  }
  match self.store.put(entry, store_snapshot, now_ms) {
    Ok(_) => Ok(true)
    Err(error) => {
      self.retain("page cache put", error)
      Ok(false)
    }
  }
}

///|
pub impl @frontend.PageCacheBackend for PageCacheAdapter with bump(
  self,
  tag,
) {
  match self.store.bump_tag(tag) {
    Ok(_) => {
      self.poisoned.val.retain(fn(poisoned) { poisoned != tag })
      match find_in(self.mirror.val, fn(entry) { entry.0 == tag }) {
        Some(current) => self.mirror_set(tag, current.1 + 1L)
        None => ()
      }
      Ok(())
    }
    Err(error) => {
      if !self.poisoned.val.contains(tag) {
        self.poisoned.val.push(tag)
      }
      self.retain("page cache bump \{tag}", error)
      Err(error.message())
    }
  }
}
