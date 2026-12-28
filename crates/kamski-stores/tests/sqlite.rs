use kamski_stores::{
    CredentialTable, FixedClock, Scope, SessionStore, SqliteOptions, SqliteStores,
};
use serde_json::json;
use std::sync::Arc;

fn temp_db(name: &str) -> std::path::PathBuf {
    let dir =
        std::path::PathBuf::from(std::env::var("HOME").unwrap()).join(".cache/kamski-test-dbs");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(format!("{name}-{}.sqlite", std::process::id()));
    let _ = std::fs::remove_file(&path);
    path
}

#[test]
fn file_store_is_host_scope_and_persists_across_reopen() {
    let path = temp_db("persist");
    {
        let store = SqliteStores::open(&path, SqliteOptions::default()).unwrap();
        assert_eq!(store.scope(), Scope::Host);
        store
            .set("s1", json!({"user": "mina"}), Some(3600))
            .unwrap();
    }
    {
        let store = SqliteStores::open(&path, SqliteOptions::default()).unwrap();
        let record = store.get("s1").unwrap().unwrap();
        assert_eq!(record.data, json!({"user": "mina"}));
        assert!(record.expires_at_ms.is_some());
    }
    let _ = std::fs::remove_file(&path);
}

#[test]
fn sqlite_session_expiry_and_cas_update() {
    let clock = Arc::new(FixedClock::new(1_000_000));
    let store =
        SqliteStores::open_in_memory_with_clock(SqliteOptions::default(), clock.clone()).unwrap();
    store.set("s", json!(1), Some(10)).unwrap();
    assert!(store.update_if_present("s", json!(2), Some(10)).unwrap());
    assert_eq!(store.get("s").unwrap().unwrap().data, json!(2));
    clock.advance_ms(10_000);
    assert_eq!(store.get("s").unwrap(), None);
    assert!(!store.update_if_present("s", json!(3), Some(10)).unwrap());
    assert_eq!(store.get("s").unwrap(), None, "not resurrected");
}

#[test]
fn sqlite_corrupt_session_is_corrupt_not_absent() {
    let path = temp_db("corrupt-session");
    let store = SqliteStores::open(&path, SqliteOptions::default()).unwrap();
    store.set("s", json!({"user": 1}), None).unwrap();
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute(
        "UPDATE kamski_sessions SET data = 'not json' WHERE id = 's'",
        [],
    )
    .unwrap();
    drop(conn);
    let err = store.get("s").unwrap_err();
    assert_eq!(err.kind(), "corrupt");
    assert!(!err.is_retryable());
    assert!(err.to_string().contains("kamski_sessions"), "{err}");
    drop(store);
    let _ = std::fs::remove_file(&path);
}

#[test]
fn sqlite_credential_column_mismatch_fails_at_open() {
    let path = temp_db("credential-mismatch");
    {
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute_batch(
            "CREATE TABLE accounts (id TEXT PRIMARY KEY, secret TEXT, version INTEGER);",
        )
        .unwrap();
    }
    let err = SqliteStores::open(
        &path,
        SqliteOptions {
            credential_table: Some(
                CredentialTable::new("accounts", "id", "password_hash", "epoch", 0).unwrap(),
            ),
            ..SqliteOptions::default()
        },
    )
    .unwrap_err();
    assert_eq!(err.kind(), "corrupt");
    assert!(err.to_string().contains("password_hash"), "{err}");
    assert!(err.to_string().contains("accounts"), "{err}");
    let _ = std::fs::remove_file(&path);
}

#[test]
fn sqlite_open_missing_directory_is_unavailable() {
    let path = std::path::PathBuf::from(std::env::var("HOME").unwrap())
        .join(".cache/kamski-test-dbs/no-such-dir/db.sqlite");
    let err = SqliteStores::open(&path, SqliteOptions::default()).unwrap_err();
    assert_eq!(err.kind(), "unavailable");
    assert!(err.is_retryable());
}
