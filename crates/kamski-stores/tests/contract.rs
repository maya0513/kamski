use kamski_stores::{
    Atomicity, FixedClock, MemoryMailOutboxStore, MemoryPasswordStore, MemorySessionStore, Scope,
    SessionStore, SqliteOptions, SqliteStores, StoreError, check_scope, require_atomicity,
};
use serde_json::json;
use std::sync::Arc;

#[test]
fn scope_mismatch_names_both_scopes_and_the_fix() {
    let err = check_scope("session store", Scope::Shared, Scope::Process).unwrap_err();
    let message = err.to_string();
    assert!(message.contains("\"shared\""), "{message}");
    assert!(message.contains("\"process\""), "{message}");
    assert!(check_scope("s", Scope::Host, Scope::Host).is_ok());
}

#[test]
fn transactional_requirement_rejects_single_process_store() {
    // A-18: the memory password store is rejected where
    // transactional is required, not silently weakened.
    let outbox = MemoryMailOutboxStore::new();
    let store = MemoryPasswordStore::new(outbox);
    let err = require_atomicity(
        "password reset store",
        Atomicity::Transactional,
        kamski_stores::PasswordResetStore::atomicity(&store),
    )
    .unwrap_err();
    assert!(err.to_string().contains("transactional"), "{err}");
    assert!(err.to_string().contains("single-process"), "{err}");
    // The mail outbox accepts either declaration.
    assert!(
        require_atomicity(
            "mail outbox store",
            Atomicity::SingleProcess,
            Atomicity::SingleProcess
        )
        .is_ok()
    );
    assert!(
        require_atomicity(
            "password reset store",
            Atomicity::Transactional,
            Atomicity::Transactional
        )
        .is_ok()
    );
}

#[test]
fn store_error_classification() {
    let invalid = StoreError::invalid_argument("key must not be empty");
    assert_eq!(invalid.kind(), "invalid_argument");
    assert!(!invalid.is_retryable());
    let corrupt = StoreError::corrupt("row 1 unreadable");
    assert_eq!(corrupt.kind(), "corrupt");
    assert!(!corrupt.is_retryable());
    let unavailable = StoreError::unavailable("disk gone");
    assert_eq!(unavailable.kind(), "unavailable");
    assert!(unavailable.is_retryable());
    assert!(unavailable.to_string().contains("disk gone"));
}

#[test]
fn session_expiry_follows_injected_clock() {
    let clock = Arc::new(FixedClock::new(1_000_000));
    let store = MemorySessionStore::with_clock(clock.clone());
    store.set("s", json!({"user": 1}), Some(10)).unwrap();
    clock.advance_ms(9_999);
    assert!(store.get("s").unwrap().is_some());
    clock.advance_ms(1);
    assert_eq!(store.get("s").unwrap(), None);
    // update_if_present does not resurrect (A-03).
    assert!(
        !store
            .update_if_present("s", json!({"user": 2}), Some(10))
            .unwrap()
    );
    assert_eq!(store.get("s").unwrap(), None);
    store.set("s", json!({"user": 3}), Some(10)).unwrap();
    assert!(
        store
            .update_if_present("s", json!({"user": 4}), Some(10))
            .unwrap()
    );
    assert_eq!(store.get("s").unwrap().unwrap().data, json!({"user": 4}));
    store.delete("s").unwrap();
    assert!(!store.update_if_present("s", json!({}), None).unwrap());
}

#[test]
fn session_empty_id_is_invalid_argument() {
    let store = MemorySessionStore::new();
    let err = store.get("").unwrap_err();
    assert_eq!(err.kind(), "invalid_argument");
    assert!(err.to_string().contains("id"), "{err}");
}

#[test]
fn sqlite_memory_declares_process_scope() {
    let store = SqliteStores::open_in_memory(SqliteOptions::default()).unwrap();
    assert_eq!(store.scope(), Scope::Process);
    assert_eq!(SessionStore::scope(&store), Scope::Process);
}

#[test]
fn sqlite_bad_options_name_the_declaration() {
    let err = SqliteStores::open_in_memory(SqliteOptions {
        page_cache_max_bytes: 0,
        ..SqliteOptions::default()
    })
    .unwrap_err();
    assert!(err.to_string().contains("page_cache_max_bytes"), "{err}");
}
