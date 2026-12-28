use kamski_stores::{
    ClaimOutcome, EndpointIdempotencyStore, FixedClock, IdempotencyState, JobClaimOutcome,
    JobDedupeState, JobDedupeStore, MemoryIdempotencyStore, MemoryJobDedupeStore, SqliteOptions,
    SqliteStores, StoredResponse,
};
use std::sync::Arc;

fn response() -> StoredResponse {
    StoredResponse {
        status: 201,
        headers: vec![("content-type".to_string(), "application/json".to_string())],
        body: b"{\"ok\":true}".to_vec(),
    }
}

fn exercise_idempotency(store: &dyn EndpointIdempotencyStore, clock: &FixedClock) {
    // Vector 4.3: one claim wins, duplicate sees the pending record.
    assert_eq!(
        store.claim("k", "fp1", "claim-a", 60_000).unwrap(),
        ClaimOutcome::Claimed
    );
    match store.claim("k", "fp1", "claim-b", 60_000).unwrap() {
        ClaimOutcome::Duplicate(record) => {
            assert_eq!(record.state, IdempotencyState::Pending);
            assert_eq!(record.fingerprint, "fp1");
            assert_eq!(record.claim_id, "claim-a");
        }
        other => panic!("expected duplicate, got {other:?}"),
    }
    // Another claim id cannot complete or release (S-04).
    assert!(!store.complete("k", "claim-b", response(), 60_000).unwrap());
    assert!(!store.release("k", "claim-b").unwrap());
    // The winner completes; replay record is stored.
    assert!(store.complete("k", "claim-a", response(), 60_000).unwrap());
    let record = store.peek("k").unwrap().unwrap();
    assert_eq!(record.state, IdempotencyState::Completed);
    assert_eq!(record.response, Some(response()));
    // Completed records cannot be released.
    assert!(!store.release("k", "claim-a").unwrap());
    // After retention expiry the key is claimable again.
    clock.advance_ms(60_000);
    assert_eq!(store.peek("k").unwrap(), None);
    assert_eq!(
        store.claim("k", "fp2", "claim-c", 1_000).unwrap(),
        ClaimOutcome::Claimed
    );
    // Pending lease expiry also frees the key.
    clock.advance_ms(1_000);
    assert_eq!(
        store.claim("k", "fp2", "claim-d", 1_000).unwrap(),
        ClaimOutcome::Claimed
    );
    // retain_completed 0 releases immediately (guard only).
    assert!(store.complete("k", "claim-d", response(), 0).unwrap());
    assert_eq!(store.peek("k").unwrap(), None);
    // Release frees a pending claim for retry.
    assert_eq!(
        store.claim("k", "fp3", "claim-e", 1_000).unwrap(),
        ClaimOutcome::Claimed
    );
    assert!(store.release("k", "claim-e").unwrap());
    assert_eq!(store.peek("k").unwrap(), None);
}

#[test]
fn memory_idempotency_store() {
    let clock = Arc::new(FixedClock::new(100_000));
    let store = MemoryIdempotencyStore::with_options(None, clock.clone()).unwrap();
    exercise_idempotency(&store, &clock);
}

#[test]
fn sqlite_idempotency_store() {
    let clock = Arc::new(FixedClock::new(100_000));
    let store =
        SqliteStores::open_in_memory_with_clock(SqliteOptions::default(), clock.clone()).unwrap();
    exercise_idempotency(&store, &clock);
}

#[test]
fn idempotency_cap_evicts_closest_to_expiry() {
    let clock = Arc::new(FixedClock::new(0));
    let store = MemoryIdempotencyStore::with_options(Some(2), clock.clone()).unwrap();
    store.claim("a", "fp", "1", 10_000).unwrap();
    store.claim("b", "fp", "2", 1_000).unwrap();
    store.claim("c", "fp", "3", 5_000).unwrap();
    // b expires soonest, so b is evicted.
    assert!(store.peek("a").unwrap().is_some());
    assert_eq!(store.peek("b").unwrap(), None);
    assert!(store.peek("c").unwrap().is_some());
}

#[test]
fn idempotency_argument_errors() {
    let store = MemoryIdempotencyStore::new();
    assert!(store.claim("", "fp", "c", 1).is_err());
    assert!(store.claim("k", "", "c", 1).is_err());
    assert!(store.claim("k", "fp", "c", 0).is_err());
    store.claim("k", "fp", "c", 1000).unwrap();
    let bad = StoredResponse {
        status: 99,
        headers: vec![],
        body: vec![],
    };
    let err = store.complete("k", "c", bad, 1000).unwrap_err();
    assert!(err.to_string().contains("status"), "{err}");
}

fn exercise_job_dedupe(store: &dyn JobDedupeStore, clock: &FixedClock) {
    assert_eq!(
        store.claim("job:k", Some("fp1"), "a", 60_000).unwrap(),
        JobClaimOutcome::Claimed
    );
    match store.claim("job:k", Some("fp2"), "b", 60_000).unwrap() {
        JobClaimOutcome::Duplicate(record) => {
            assert_eq!(record.state, JobDedupeState::Pending);
            assert_eq!(record.fingerprint.as_deref(), Some("fp1"));
        }
        other => panic!("expected duplicate, got {other:?}"),
    }
    assert!(!store.complete("job:k", "b", 60_000).unwrap());
    assert!(store.complete("job:k", "a", 60_000).unwrap());
    let record = store.peek("job:k").unwrap().unwrap();
    assert_eq!(record.state, JobDedupeState::Completed);
    clock.advance_ms(60_000);
    assert_eq!(store.peek("job:k").unwrap(), None);
    // Dead-letter release frees the key at once (B-42).
    store.claim("job:k", None, "c", 60_000).unwrap();
    assert!(store.release("job:k", "c").unwrap());
    assert_eq!(
        store.claim("job:k", None, "d", 60_000).unwrap(),
        JobClaimOutcome::Claimed
    );
    // retain_completed 0 releases on complete.
    assert!(store.complete("job:k", "d", 0).unwrap());
    assert_eq!(store.peek("job:k").unwrap(), None);
}

#[test]
fn memory_job_dedupe_store() {
    let clock = Arc::new(FixedClock::new(100_000));
    let store = MemoryJobDedupeStore::with_options(None, clock.clone()).unwrap();
    exercise_job_dedupe(&store, &clock);
}

#[test]
fn sqlite_job_dedupe_store() {
    let clock = Arc::new(FixedClock::new(100_000));
    let store =
        SqliteStores::open_in_memory_with_clock(SqliteOptions::default(), clock.clone()).unwrap();
    exercise_job_dedupe(&store, &clock);
}
