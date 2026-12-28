///|
/// A page-cache store whose failures are switched on per operation,
/// wrapping the memory store for the success path.
struct FlakyCacheStore {
  inner : @stores.MemoryStore
  fail_get : @ref.Ref[Bool]
  fail_put : @ref.Ref[Bool]
  fail_bump : @ref.Ref[Bool]
}

///|
fn unavailable() -> @stores.StoreError {
  @stores.StoreError::Unavailable("store is down")
}

///|
pub impl @stores.PageCacheStore for FlakyCacheStore with scope(_) {
  @stores.Scope::Process
}

///|
pub impl @stores.PageCacheStore for FlakyCacheStore with snapshot(
  self,
  tags,
) {
  @stores.PageCacheStore::snapshot(self.inner, tags)
}

///|
pub impl @stores.PageCacheStore for FlakyCacheStore with get(
  self,
  key,
  now_ms,
) {
  if self.fail_get.val {
    Err(unavailable())
  } else {
    @stores.PageCacheStore::get(self.inner, key, now_ms)
  }
}

///|
pub impl @stores.PageCacheStore for FlakyCacheStore with put(
  self,
  entry,
  snapshot,
  now_ms,
) {
  if self.fail_put.val {
    Err(unavailable())
  } else {
    @stores.PageCacheStore::put(self.inner, entry, snapshot, now_ms)
  }
}

///|
pub impl @stores.PageCacheStore for FlakyCacheStore with bump_tag(
  self,
  tag,
) {
  if self.fail_bump.val {
    Err(unavailable())
  } else {
    @stores.PageCacheStore::bump_tag(self.inner, tag)
  }
}

///|
pub impl @stores.PageCacheStore for FlakyCacheStore with delete(
  self,
  key,
) {
  @stores.PageCacheStore::delete(self.inner, key)
}

///|
async test "RV-06 store failures are misses and retained, bump failure poisons" {
  let store : FlakyCacheStore = {
    inner: must(@stores.MemoryStore::new()),
    fail_get: @ref.Ref(false),
    fail_put: @ref.Ref(false),
    fail_bump: @ref.Ref(false),
  }
  let renders = @ref.Ref(0)
  let page = must(
    @frontend.page_decl(
      path="/cached",
      render_mode=@frontend.RenderMode::ServerRender,
      load=fn(_) {
        renders.val += 1
        @frontend.props_result(obj([]))
      },
      render=fn(_) { Ok(@frontend.text("cached")) },
      cache=Some(
        must(
          @frontend.page_cache_decl(ttl_seconds=600L, tags=["page:cached"]),
        ),
      ),
    ),
  )
  let builder = app_builder()
  ignore(
    must(builder.frontend(must(@frontend.frontend(pages=[page])))),
  )
  ignore(must(builder.page_cache(store)))
  let app = must(builder.build())
  let first = app.dispatch(
    make_request(@core.Method::Get, "/cached"),
    context(),
  )
  assert_eq(first.status, 200)
  let hit = app.dispatch(
    make_request(@core.Method::Get, "/cached"),
    @backend.dispatch_context(now_ms=2000L),
  )
  assert_eq(hit.headers.get("x-kamski-cache"), Some("hit"))
  assert_eq(renders.val, 1)
  // A failing get is a miss: fresh render, failure retained.
  store.fail_get.val = true
  let miss = app.dispatch(
    make_request(@core.Method::Get, "/cached"),
    @backend.dispatch_context(now_ms=3000L),
  )
  assert_eq(miss.status, 200)
  assert_eq(miss.headers.get("x-kamski-cache"), None)
  assert_eq(renders.val, 2)
  assert_true(app.cache_failures().length() >= 1)
  store.fail_get.val = false
  // A failed bump poisons the tag: the entry is not served again
  // until a bump succeeds.
  store.fail_bump.val = true
  assert_true(app.bump_cache_tag("page:cached") is Err(_))
  let poisoned = app.dispatch(
    make_request(@core.Method::Get, "/cached"),
    @backend.dispatch_context(now_ms=4000L),
  )
  assert_eq(poisoned.headers.get("x-kamski-cache"), None)
  store.fail_bump.val = false
  assert_true(app.bump_cache_tag("page:cached") is Ok(_))
  // After the successful bump the old entry is stale; the next
  // render stores a fresh one that then hits.
  let _ = app.dispatch(
    make_request(@core.Method::Get, "/cached"),
    @backend.dispatch_context(now_ms=5000L),
  )
  let fresh_hit = app.dispatch(
    make_request(@core.Method::Get, "/cached"),
    @backend.dispatch_context(now_ms=6000L),
  )
  assert_eq(fresh_hit.headers.get("x-kamski-cache"), Some("hit"))
}
