use kamski_stores::{
    AuthStateStore, FixedClock, MemoryAuthStateStore, MemoryObjectStore, MemoryPageCacheStore,
    ObjectStore, PageCacheStore, SqliteOptions, SqliteStores,
};
use serde_json::json;
use std::sync::Arc;

fn exercise_auth_state(store: &dyn AuthStateStore, clock: &FixedClock) {
    // Vector 4.4: put -> take -> take; expired take is None.
    store.put("state", json!({"next": "/home"}), 1000).unwrap();
    assert_eq!(store.take("state").unwrap(), Some(json!({"next": "/home"})));
    assert_eq!(store.take("state").unwrap(), None);
    store.put("state", json!(1), 1000).unwrap();
    clock.advance_ms(1000);
    assert_eq!(store.take("state").unwrap(), None);
    assert!(store.put("", json!(1), 1000).is_err());
    assert!(store.put("k", json!(1), 0).is_err());
}

#[test]
fn memory_auth_state_store() {
    let clock = Arc::new(FixedClock::new(50_000));
    let store = MemoryAuthStateStore::with_options(None, clock.clone()).unwrap();
    exercise_auth_state(&store, &clock);
}

#[test]
fn sqlite_auth_state_store() {
    let clock = Arc::new(FixedClock::new(50_000));
    let store =
        SqliteStores::open_in_memory_with_clock(SqliteOptions::default(), clock.clone()).unwrap();
    exercise_auth_state(&store, &clock);
}

fn exercise_object(store: &dyn ObjectStore) {
    let meta = store
        .put("uploads/b.txt", b"bee".to_vec(), Some("text/plain"))
        .unwrap();
    assert_eq!(meta.size_bytes, 3);
    store.put("uploads/a.txt", b"aye".to_vec(), None).unwrap();
    store
        .put("uploads/sub/c.txt", b"see".to_vec(), None)
        .unwrap();
    store.put("other.txt", b"oh".to_vec(), None).unwrap();
    let object = store.get("uploads/b.txt").unwrap().unwrap();
    assert_eq!(object.bytes, b"bee");
    assert_eq!(object.meta.content_type.as_deref(), Some("text/plain"));
    assert_eq!(store.head("missing.txt").unwrap(), None);
    // Key-ordered pagination across the prefix (S-08).
    let page = store.list("uploads/", None, 2).unwrap();
    let keys: Vec<&str> = page.objects.iter().map(|m| m.key.as_str()).collect();
    assert_eq!(keys, vec!["uploads/a.txt", "uploads/b.txt"]);
    let cursor = page.next_cursor.expect("more pages");
    let page = store.list("uploads/", Some(&cursor), 2).unwrap();
    let keys: Vec<&str> = page.objects.iter().map(|m| m.key.as_str()).collect();
    assert_eq!(keys, vec!["uploads/sub/c.txt"]);
    assert_eq!(page.next_cursor, None);
    // Overwrite replaces; delete reports.
    store.put("uploads/b.txt", b"bee2".to_vec(), None).unwrap();
    assert_eq!(store.get("uploads/b.txt").unwrap().unwrap().bytes, b"bee2");
    assert!(store.delete("uploads/b.txt").unwrap());
    assert!(!store.delete("uploads/b.txt").unwrap());
    // Key validation names the rule.
    for bad in ["", "/abs", "a//b", "a/../b", "a/./b", "trailing/"] {
        let err = store.put(bad, vec![], None).unwrap_err();
        assert!(err.to_string().contains("object key"), "{bad}: {err}");
    }
    assert!(store.list("", None, 0).is_err());
}

#[test]
fn memory_object_store() {
    let store = MemoryObjectStore::new();
    exercise_object(&store);
    // Declared size cap rejects instead of truncating.
    let capped =
        MemoryObjectStore::with_options(None, Some(2), Arc::new(kamski_stores::SystemClock))
            .unwrap();
    let err = capped.put("a", vec![1, 2, 3], None).unwrap_err();
    assert!(err.to_string().contains("max_object_bytes"), "{err}");
}

#[test]
fn sqlite_object_store() {
    let store = SqliteStores::open_in_memory(SqliteOptions {
        object_max_bytes: Some(1024),
        ..SqliteOptions::default()
    })
    .unwrap();
    exercise_object(&store);
}

fn exercise_page_cache(store: &dyn PageCacheStore, clock: &FixedClock) {
    let snapshot = store
        .tag_snapshot(&["article:1".to_string(), "index".to_string()])
        .unwrap();
    assert!(
        store
            .put(
                "/articles/1",
                b"<html>one</html>".to_vec(),
                vec![("content-type".to_string(), "text/html".to_string())],
                60_000,
                snapshot,
            )
            .unwrap()
    );
    let entry = store.get("/articles/1").unwrap().unwrap();
    assert_eq!(entry.body, b"<html>one</html>");
    assert_eq!(entry.tags, vec!["article:1", "index"]);
    // Vector 4.5: bumping a tag makes the snapshot stale.
    store.bump_tag("article:1").unwrap();
    assert_eq!(store.get("/articles/1").unwrap(), None);
    // A snapshot taken before a bump stores already-stale content.
    let snapshot = store.tag_snapshot(&["index".to_string()]).unwrap();
    store.bump_tag("index").unwrap();
    store
        .put("/index", b"stale".to_vec(), vec![], 60_000, snapshot)
        .unwrap();
    assert_eq!(store.get("/index").unwrap(), None);
    // TTL expiry.
    let snapshot = store.tag_snapshot(&[]).unwrap();
    store
        .put("/plain", b"p".to_vec(), vec![], 1000, snapshot)
        .unwrap();
    assert!(store.get("/plain").unwrap().is_some());
    clock.advance_ms(1000);
    assert_eq!(store.get("/plain").unwrap(), None);
    assert!(
        store
            .put("/x", vec![], vec![], 0, store.tag_snapshot(&[]).unwrap())
            .is_err()
    );
}

#[test]
fn memory_page_cache_store() {
    let clock = Arc::new(FixedClock::new(100_000));
    let store = MemoryPageCacheStore::with_clock(1024, 100, clock.clone()).unwrap();
    exercise_page_cache(&store, &clock);
    // Oversized entries are not stored, and say so.
    let snapshot = store.tag_snapshot(&[]).unwrap();
    assert!(
        !store
            .put("/big", vec![0; 2048], vec![], 1000, snapshot)
            .unwrap()
    );
    assert_eq!(store.get("/big").unwrap(), None);
}

#[test]
fn memory_page_cache_epoch_reset() {
    // Vector 4.5: past the tracked-tag cap the epoch resets and
    // everything recorded is stale.
    let clock = Arc::new(FixedClock::new(0));
    let store = MemoryPageCacheStore::with_clock(1024, 2, clock).unwrap();
    let snapshot = store.tag_snapshot(&["a".to_string()]).unwrap();
    store
        .put("/a", b"a".to_vec(), vec![], 60_000, snapshot)
        .unwrap();
    assert!(store.get("/a").unwrap().is_some());
    store.tag_snapshot(&["b".to_string()]).unwrap();
    // Tracking a third tag exceeds the cap of 2.
    store.tag_snapshot(&["c".to_string()]).unwrap();
    assert_eq!(store.get("/a").unwrap(), None);
}

#[test]
fn sqlite_page_cache_store() {
    let clock = Arc::new(FixedClock::new(100_000));
    let store = SqliteStores::open_in_memory_with_clock(
        SqliteOptions {
            page_cache_max_bytes: 1024,
            page_cache_max_tracked_tags: 100,
            ..SqliteOptions::default()
        },
        clock.clone(),
    )
    .unwrap();
    exercise_page_cache(&store, &clock);
}

#[test]
fn sqlite_page_cache_epoch_reset() {
    let store = SqliteStores::open_in_memory(SqliteOptions {
        page_cache_max_tracked_tags: 2,
        ..SqliteOptions::default()
    })
    .unwrap();
    let store: &dyn PageCacheStore = &store;
    let snapshot = store.tag_snapshot(&["a".to_string()]).unwrap();
    store
        .put("/a", b"a".to_vec(), vec![], 60_000, snapshot)
        .unwrap();
    assert!(store.get("/a").unwrap().is_some());
    store.tag_snapshot(&["b".to_string()]).unwrap();
    store.tag_snapshot(&["c".to_string()]).unwrap();
    assert_eq!(store.get("/a").unwrap(), None);
}
