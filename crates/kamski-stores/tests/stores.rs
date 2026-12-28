use kamski_stores::{MemorySessionStore, MemoryStore, Scope, SessionStore};
use serde_json::json;

#[test]
fn memory_store_basics_and_scope() {
    let store: MemoryStore<i32> = MemoryStore::new(None).unwrap();
    assert_eq!(store.scope(), Scope::Process);
    assert_eq!(store.scope().as_str(), "process");
    assert_eq!(store.get("missing"), None);
    store.set("a", 1);
    store.set("a", 2);
    assert_eq!(store.get("a"), Some(2));
    store.delete("a");
    assert_eq!(store.get("a"), None);
    store.delete("a"); // idempotent
}

#[test]
fn memory_store_zero_limit_is_a_declaration_error() {
    let err = MemoryStore::<i32>::new(Some(0)).unwrap_err();
    assert!(err.to_string().contains("max_entries"));
}

#[test]
fn memory_store_evicts_oldest_beyond_limit() {
    let store = MemoryStore::new(Some(2)).unwrap();
    store.set("a", 1);
    store.set("b", 2);
    store.set("c", 3);
    assert_eq!(store.get("a"), None);
    assert_eq!(store.get("b"), Some(2));
    assert_eq!(store.get("c"), Some(3));
    // Re-setting refreshes position; reading does not.
    store.set("b", 20);
    store.set("d", 4);
    assert_eq!(store.get("c"), None);
    assert_eq!(store.get("b"), Some(20));
}

#[test]
fn memory_store_values_are_isolated_by_clone() {
    let store = MemoryStore::new(None).unwrap();
    let mut data = json!({ "nested": { "n": 1 } });
    store.set("k", data.clone());
    data["nested"]["n"] = json!(99);
    let mut got = store.get("k").unwrap();
    assert_eq!(got, json!({ "nested": { "n": 1 } }));
    got["nested"]["n"] = json!(42);
    assert_eq!(store.get("k").unwrap(), json!({ "nested": { "n": 1 } }));
}

// Vector 34: session store set/get with ttl, delete, missing, scope.
#[test]
fn vector_34_memory_session_store() {
    let store = MemorySessionStore::new();
    assert_eq!(store.scope(), Scope::Process);
    store.set("a", json!({ "user": "mina" }), Some(10)).unwrap();
    let record = store.get("a").unwrap().unwrap();
    assert_eq!(record.data, json!({ "user": "mina" }));
    assert!(record.expires_at_ms.is_some());
    store.delete("a").unwrap();
    assert_eq!(store.get("a").unwrap(), None);
    assert_eq!(store.get("missing").unwrap(), None);
}

#[test]
fn session_store_expiry_and_no_ttl() {
    let store = MemorySessionStore::new();
    // ttl 0 expires immediately; expired records are not returned.
    store.set("gone", json!(1), Some(0)).unwrap();
    assert_eq!(store.get("gone").unwrap(), None);
    // No ttl: no expiry recorded.
    store.set("kept", json!(2), None).unwrap();
    let record = store.get("kept").unwrap().unwrap();
    assert_eq!(record.expires_at_ms, None);
    // Overwrite replaces data and expiry.
    store.set("kept", json!(3), Some(60)).unwrap();
    let record = store.get("kept").unwrap().unwrap();
    assert_eq!(record.data, json!(3));
    assert!(record.expires_at_ms.is_some());
}

#[test]
fn session_store_usable_through_trait_object() {
    let store: Box<dyn SessionStore> = Box::new(MemorySessionStore::new());
    store.set("s", json!({}), None).unwrap();
    assert!(store.get("s").unwrap().is_some());
    assert_eq!(store.scope(), Scope::Process);
}
