use kamski_stores::{
    Atomicity, BodyRetention, Clock, CredentialTable, ExpectedHash, FixedClock, InsertOutcome,
    MailMessage, MailOutboxStore, MemoryMailOutboxStore, MemoryPasswordStore, OutboxInsert,
    OutboxStatus, PasswordChangeStore, PasswordResetStore, Scope, SqliteOptions, SqliteStores,
};
use std::sync::Arc;

fn mail(body: &str) -> MailMessage {
    MailMessage::new("user@example.com", "Reset your password", body)
}

fn exercise_outbox(store: &dyn MailOutboxStore, clock: &FixedClock) {
    // Vector 3.19: same key twice inserts once.
    let first = match store.insert_if_absent("k1", mail("link-1")).unwrap() {
        InsertOutcome::Inserted(entry) => entry,
        other => panic!("expected inserted, got {other:?}"),
    };
    match store.insert_if_absent("k1", mail("link-other")).unwrap() {
        InsertOutcome::Existing(entry) => {
            assert_eq!(entry.id, first.id);
            assert_eq!(entry.message.body, "link-1");
        }
        other => panic!("expected existing, got {other:?}"),
    }
    // Claim under lease; a second relay cannot claim it.
    let due = store.claim_due("relay-a", 60_000, 10).unwrap();
    assert_eq!(due.claimed.len(), 1);
    assert_eq!(due.claimed[0].attempts, 1);
    assert!(due.corrupt.is_empty());
    assert!(
        store
            .claim_due("relay-b", 60_000, 10)
            .unwrap()
            .claimed
            .is_empty()
    );
    // Only the holder records the outcome.
    assert!(
        !store
            .mark_sent(first.id, "relay-b", BodyRetention::ClearOnTerminal)
            .unwrap()
    );
    // Failure with a retry time releases the lease and backs off.
    assert!(
        store
            .record_failure(
                first.id,
                "relay-a",
                "smtp down",
                Some(clock.now_ms() + 5_000),
                BodyRetention::ClearOnTerminal,
            )
            .unwrap()
    );
    assert!(
        store
            .claim_due("relay-a", 60_000, 10)
            .unwrap()
            .claimed
            .is_empty()
    );
    clock.advance_ms(5_000);
    let due = store.claim_due("relay-a", 60_000, 10).unwrap();
    assert_eq!(due.claimed[0].attempts, 2);
    assert_eq!(due.claimed[0].last_error.as_deref(), Some("smtp down"));
    // Leased entries cannot be cancelled (S-07).
    assert!(!store.cancel(first.id, BodyRetention::Retain).unwrap());
    // Sent with clear-on-terminal clears the body (vector 3.20).
    assert!(
        store
            .mark_sent(first.id, "relay-a", BodyRetention::ClearOnTerminal)
            .unwrap()
    );
    let entry = store.get(first.id).unwrap().unwrap();
    assert_eq!(entry.status, OutboxStatus::Sent);
    assert!(entry.body_cleared);
    assert_eq!(entry.message.body, "");
    assert_eq!(entry.message.subject, "Reset your password");

    // Dead letter keeps the body under clear-on-sent and requeues.
    let second = match store.insert_if_absent("k2", mail("link-2")).unwrap() {
        InsertOutcome::Inserted(entry) => entry,
        other => panic!("expected inserted, got {other:?}"),
    };
    store.claim_due("relay-a", 60_000, 10).unwrap();
    assert!(
        store
            .record_failure(
                second.id,
                "relay-a",
                "mailbox gone",
                None,
                BodyRetention::ClearOnSent,
            )
            .unwrap()
    );
    let entry = store.get(second.id).unwrap().unwrap();
    assert_eq!(entry.status, OutboxStatus::Dead);
    assert!(!entry.body_cleared);
    assert!(store.requeue(second.id).unwrap());
    let entry = store.get(second.id).unwrap().unwrap();
    assert_eq!(entry.status, OutboxStatus::Pending);
    assert_eq!(entry.attempts, 0);
    // Cancel of an unleased pending entry.
    assert!(store.cancel(second.id, BodyRetention::Retain).unwrap());
    assert_eq!(
        store.get(second.id).unwrap().unwrap().status,
        OutboxStatus::Cancelled
    );
    assert_eq!(store.list(None, 10, 0).unwrap().len(), 2);
    assert_eq!(
        store.list(Some(OutboxStatus::Sent), 10, 0).unwrap().len(),
        1
    );
    assert!(store.get_by_key("k1").unwrap().is_some());
    // Message validation names the problem.
    let err = store
        .insert_if_absent("k3", MailMessage::new("", "s", "b"))
        .unwrap_err();
    assert!(err.to_string().contains("recipient"), "{err}");
}

#[test]
fn memory_mail_outbox() {
    let clock = Arc::new(FixedClock::new(1_000_000));
    let store = MemoryMailOutboxStore::with_clock(clock.clone());
    assert_eq!(store.scope(), Scope::Process);
    assert_eq!(store.atomicity(), Atomicity::SingleProcess);
    exercise_outbox(&store, &clock);
}

#[test]
fn sqlite_mail_outbox() {
    let clock = Arc::new(FixedClock::new(1_000_000));
    let store =
        SqliteStores::open_in_memory_with_clock(SqliteOptions::default(), clock.clone()).unwrap();
    assert_eq!(store.atomicity(), Atomicity::Transactional);
    exercise_outbox(&store, &clock);
}

fn credential_table() -> CredentialTable {
    CredentialTable::new("credentials", "user_id", "password_hash", "epoch", 0).unwrap()
}

fn exercise_reset_change(
    reset: &dyn PasswordResetStore,
    change: &dyn PasswordChangeStore,
    outbox: &dyn MailOutboxStore,
    clock: &FixedClock,
    seed: &dyn Fn(&str, &str, i64),
) {
    seed("user-1", "hash-old", 3);
    // Issue: replaces previous tokens and enqueues mail together.
    reset
        .issue_replacing_previous_and_enqueueing_mail(
            "user-1",
            "token-hash-1",
            clock.now_ms() + 60_000,
            OutboxInsert {
                idempotency_key: "reset:user-1:1".to_string(),
                message: mail("reset link 1"),
            },
        )
        .unwrap();
    reset
        .issue_replacing_previous_and_enqueueing_mail(
            "user-1",
            "token-hash-2",
            clock.now_ms() + 60_000,
            OutboxInsert {
                idempotency_key: "reset:user-1:2".to_string(),
                message: mail("reset link 2"),
            },
        )
        .unwrap();
    assert_eq!(outbox.list(None, 10, 0).unwrap().len(), 2);
    // Superseded token is uniformly invalid (vector 3.17).
    assert_eq!(
        reset
            .redeem_claiming_token_updating_password_and_epoch("token-hash-1", "h")
            .unwrap(),
        None
    );
    // Redeem wins once and increments the epoch.
    let outcome = reset
        .redeem_claiming_token_updating_password_and_epoch("token-hash-2", "hash-new")
        .unwrap()
        .expect("valid token redeems");
    assert_eq!(outcome.epoch, 4);
    assert_eq!(
        reset
            .redeem_claiming_token_updating_password_and_epoch("token-hash-2", "h")
            .unwrap(),
        None,
        "token is single-use"
    );
    // Expired token is invalid.
    reset
        .issue_replacing_previous_and_enqueueing_mail(
            "user-1",
            "token-hash-3",
            clock.now_ms() + 1_000,
            OutboxInsert {
                idempotency_key: "reset:user-1:3".to_string(),
                message: mail("reset link 3"),
            },
        )
        .unwrap();
    clock.advance_ms(1_000);
    assert_eq!(
        reset
            .redeem_claiming_token_updating_password_and_epoch("token-hash-3", "h")
            .unwrap(),
        None
    );
    // Change with the wrong expected hash fails uniformly; with the
    // right one it increments the epoch and kills reset tokens.
    reset
        .issue_replacing_previous_and_enqueueing_mail(
            "user-1",
            "token-hash-4",
            clock.now_ms() + 60_000,
            OutboxInsert {
                idempotency_key: "reset:user-1:4".to_string(),
                message: mail("reset link 4"),
            },
        )
        .unwrap();
    assert_eq!(
        change
            .change_password_updating_epoch_and_invalidating_reset_tokens(
                "user-1",
                &ExpectedHash::Hash("hash-old".to_string()),
                "hash-newer",
            )
            .unwrap(),
        None,
        "stored hash moved on; concurrent change looks like mismatch"
    );
    let outcome = change
        .change_password_updating_epoch_and_invalidating_reset_tokens(
            "user-1",
            &ExpectedHash::Hash("hash-new".to_string()),
            "hash-newer",
        )
        .unwrap()
        .expect("matching expected hash changes");
    assert_eq!(outcome.epoch, 5);
    assert_eq!(
        reset
            .redeem_claiming_token_updating_password_and_epoch("token-hash-4", "h")
            .unwrap(),
        None,
        "change invalidated unused reset tokens"
    );
    // NoRow materializes a credential on first change (vector 3.18).
    let outcome = change
        .change_password_updating_epoch_and_invalidating_reset_tokens(
            "user-2",
            &ExpectedHash::NoRow,
            "hash-first",
        )
        .unwrap()
        .expect("first change materializes");
    assert_eq!(outcome.epoch, 1);
    assert_eq!(
        change
            .change_password_updating_epoch_and_invalidating_reset_tokens(
                "user-2",
                &ExpectedHash::NoRow,
                "hash-again",
            )
            .unwrap(),
        None,
        "row exists now"
    );
}

#[test]
fn memory_password_store() {
    let clock = Arc::new(FixedClock::new(2_000_000));
    let outbox = MemoryMailOutboxStore::with_clock(clock.clone());
    let store = MemoryPasswordStore::with_options(outbox.clone(), 0, clock.clone());
    assert_eq!(store.atomicity(), Atomicity::SingleProcess);
    exercise_reset_change(&store, &store, &outbox, &clock, &|user, hash, epoch| {
        store.seed_credential(user, hash, epoch);
    });
    let credential = store.credential("user-1").unwrap();
    assert_eq!(credential.password_hash, "hash-newer");
    assert_eq!(credential.epoch, 5);
}

fn temp_db(name: &str) -> std::path::PathBuf {
    let dir =
        std::path::PathBuf::from(std::env::var("HOME").unwrap()).join(".cache/kamski-test-dbs");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(format!("{name}-{}.sqlite", std::process::id()));
    let _ = std::fs::remove_file(&path);
    path
}

#[test]
fn sqlite_password_store() {
    let clock = Arc::new(FixedClock::new(2_000_000));
    let path = temp_db("password");
    let store = SqliteStores::open_with_clock(
        &path,
        SqliteOptions {
            credential_table: Some(credential_table()),
            ..SqliteOptions::default()
        },
        clock.clone(),
    )
    .unwrap();
    assert_eq!(store.scope(), Scope::Host);
    assert_eq!(store.atomicity(), Atomicity::Transactional);
    // Seed the app-owned credential table through its own connection.
    let seed_path = path.clone();
    exercise_reset_change(&store, &store, &store, &clock, &|user, hash, epoch| {
        let conn = rusqlite::Connection::open(&seed_path).unwrap();
        conn.execute(
            "INSERT INTO credentials (user_id, password_hash, epoch)
             VALUES (?1, ?2, ?3)",
            rusqlite::params![user, hash, epoch],
        )
        .unwrap();
    });
    let conn = rusqlite::Connection::open(&path).unwrap();
    let (hash, epoch): (String, i64) = conn
        .query_row(
            "SELECT password_hash, epoch FROM credentials WHERE user_id = 'user-1'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!(hash, "hash-newer");
    assert_eq!(epoch, 5);
    drop(conn);
    drop(store);
    let _ = std::fs::remove_file(&path);
}

#[test]
fn sqlite_corrupt_outbox_row_is_quarantined_not_blocking() {
    // Vector 3.21: corrupt due row is quarantined; other mail claims.
    let path = temp_db("corrupt-outbox");
    let store = SqliteStores::open(&path, SqliteOptions::default()).unwrap();
    store.insert_if_absent("good", mail("fine")).unwrap();
    let bad = match store.insert_if_absent("bad", mail("broken")).unwrap() {
        InsertOutcome::Inserted(entry) => entry,
        other => panic!("expected inserted, got {other:?}"),
    };
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute(
        "UPDATE kamski_mail_outbox SET headers = 'not json' WHERE id = ?1",
        [bad.id],
    )
    .unwrap();
    drop(conn);
    let due = store.claim_due("relay", 60_000, 10).unwrap();
    assert_eq!(due.claimed.len(), 1);
    assert_eq!(due.claimed[0].idempotency_key, "good");
    assert_eq!(due.corrupt.len(), 1);
    assert_eq!(due.corrupt[0].id, bad.id);
    assert_eq!(due.corrupt[0].idempotency_key.as_deref(), Some("bad"));
    // Quarantined as dead; direct read still throws naming the row.
    let err = store.get(bad.id).unwrap_err();
    assert_eq!(err.kind(), "corrupt");
    assert!(err.to_string().contains("kamski_mail_outbox"), "{err}");
    drop(store);
    let _ = std::fs::remove_file(&path);
}

#[test]
fn sqlite_password_without_credential_declaration_names_it() {
    let store = SqliteStores::open_in_memory(SqliteOptions::default()).unwrap();
    let err = store
        .issue_replacing_previous_and_enqueueing_mail(
            "user-1",
            "token-hash",
            9_999_999_999,
            OutboxInsert {
                idempotency_key: "k".to_string(),
                message: mail("link"),
            },
        )
        .unwrap_err();
    assert!(err.to_string().contains("credential_table"), "{err}");
}

#[test]
fn credential_table_declaration_validation() {
    // Identifiers are interpolated into SQL; anything else is a
    // declaration error naming the field.
    let err = CredentialTable::new("users; DROP TABLE x", "id", "hash", "epoch", 0).unwrap_err();
    assert!(err.to_string().contains("table"), "{err}");
    let err = CredentialTable::new("users", "id", "id", "epoch", 0).unwrap_err();
    assert!(err.to_string().contains("two roles"), "{err}");
    assert!(CredentialTable::new("users", "id", "hash", "epoch", 0).is_ok());
}
