use kamski_stores::{
    FixedClock, MemoryRateLimitStore, RateLimitStore, Scope, SqliteOptions, SqliteStores,
    rate_consume, rate_peek, rate_record,
};
use std::sync::Arc;

#[test]
fn sliding_window_pure_transition() {
    // Limit 2 per 1000ms. Events at 0 and 400.
    let (events, decision) = rate_consume(&[], 0, 2, 1000);
    assert!(decision.allowed && decision.count == 1 && decision.remaining == 1);
    let (events, decision) = rate_consume(&events, 400, 2, 1000);
    assert!(decision.allowed && decision.count == 2 && decision.remaining == 0);
    // Third at 900: denied, oldest (0) frees at 1000.
    let (events, decision) = rate_consume(&events, 900, 2, 1000);
    assert!(!decision.allowed);
    assert_eq!(decision.retry_after_ms, 100);
    assert_eq!(decision.earliest_expiry_ms, Some(1000));
    assert_eq!(events.len(), 2, "denied consume records nothing");
    // At exactly 1000 the first event has aged out (sliding, no cliff).
    let (events, decision) = rate_consume(&events, 1000, 2, 1000);
    assert!(decision.allowed && decision.count == 2);
    assert_eq!(events, vec![400, 1000]);
    // Peek never records.
    let (_, decision) = rate_peek(&events, 1000, 2, 1000);
    assert!(!decision.allowed && decision.count == 2);
    // Record always records (failure counting), even over the limit.
    let (events, decision) = rate_record(&events, 1000, 2, 1000);
    assert_eq!(decision.count, 3);
    assert_eq!(events.len(), 3);
}

fn exercise(store: &dyn RateLimitStore, clock: &FixedClock) {
    assert_eq!(store.consume("k", 2, 1000).unwrap().count, 1);
    clock.advance_ms(100);
    assert_eq!(store.consume("k", 2, 1000).unwrap().count, 2);
    let denied = store.consume("k", 2, 1000).unwrap();
    assert!(!denied.allowed);
    assert_eq!(denied.retry_after_ms, 900);
    // A different bucket is independent.
    assert!(store.consume("other", 2, 1000).unwrap().allowed);
    // Peek does not consume; record does; reset clears.
    assert_eq!(store.peek("k", 2, 1000).unwrap().count, 2);
    store.reset("k").unwrap();
    assert_eq!(store.peek("k", 2, 1000).unwrap().count, 0);
    assert_eq!(store.record("k", 2, 1000).unwrap().count, 1);
    clock.advance_ms(1000);
    assert_eq!(store.peek("k", 2, 1000).unwrap().count, 0);
}

#[test]
fn memory_rate_limit_store() {
    let clock = Arc::new(FixedClock::new(10_000));
    let store = MemoryRateLimitStore::with_options(None, clock.clone()).unwrap();
    assert_eq!(store.scope(), Scope::Process);
    exercise(&store, &clock);
}

#[test]
fn sqlite_rate_limit_store() {
    let clock = Arc::new(FixedClock::new(10_000));
    let store =
        SqliteStores::open_in_memory_with_clock(SqliteOptions::default(), clock.clone()).unwrap();
    exercise(&store, &clock);
}

#[test]
fn rate_limit_argument_errors_name_the_fix() {
    let store = MemoryRateLimitStore::new();
    let err = store.consume("k", 0, 1000).unwrap_err();
    assert!(err.to_string().contains("limit"), "{err}");
    let err = store.consume("k", 1, 0).unwrap_err();
    assert!(err.to_string().contains("window_ms"), "{err}");
    let err = store.consume("", 1, 1000).unwrap_err();
    assert!(err.to_string().contains("key"), "{err}");
}
