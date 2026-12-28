///|
/// Object store contract (SPEC S-08): byte objects under
/// hierarchical keys, listed in key order with cursor pagination.
/// Argument violations such as exceeding the object size cap are
/// InvalidArgument, never silent truncation.
#derive(Eq, Debug)
pub(all) struct ObjectRecord {
  key : String
  bytes : Bytes
  content_type : String?
}

///|
#derive(Eq, Debug)
pub(all) struct ObjectPage {
  keys : Array[String]
  next_cursor : String?
}

///|
pub(open) trait ObjectStore {
  fn scope(Self) -> Scope
  async fn put(Self, String, Bytes, String?) -> Result[Unit, StoreError]
  async fn get(Self, String) -> Result[ObjectRecord?, StoreError]
  async fn delete(Self, String) -> Result[Bool, StoreError]
  async fn list(Self, String, String?, Int32) -> Result[ObjectPage, StoreError]
}

///|
/// Page cache store contract (SPEC S-09): TTL plus tag generations.
/// An entry records the tag generations at save time; bumping a tag
/// makes older entries stale. The runtime snapshots generations
/// before rendering and saves with that snapshot, so a bump during
/// rendering makes the saved entry immediately stale. When tracked
/// tags exceed the cap the epoch resets and every entry goes stale.
/// An unreadable entry is a cache miss and is removed, not an error:
/// the cache serves availability, not correctness. There is no
/// stale-while-revalidate.
#derive(Eq, Debug)
pub(all) struct PageCacheEntry {
  key : String
  status : Int32
  headers : @core.Headers
  body : Bytes
  stored_at_ms : Int64
  ttl_ms : Int64
  tags : Array[String]
}

///|
pub fn PageCacheEntry::clone(self : PageCacheEntry) -> PageCacheEntry {
  { ..self, tags: self.tags.copy(), }
}

///|
#derive(Eq, Debug)
pub(all) struct TagSnapshot {
  epoch : Int64
  generations : Array[(String, Int64)]
}

///|
pub(open) trait PageCacheStore {
  fn scope(Self) -> Scope
  async fn snapshot(Self, Array[String]) -> Result[TagSnapshot, StoreError]
  async fn put(Self, PageCacheEntry, TagSnapshot, Int64) -> Result[
    Unit,
    StoreError,
  ]
  async fn get(Self, String, Int64) -> Result[PageCacheEntry?, StoreError]
  async fn bump_tag(Self, String) -> Result[Unit, StoreError]
  async fn delete(Self, String) -> Result[Bool, StoreError]
}
