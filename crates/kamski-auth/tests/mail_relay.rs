use std::sync::{Arc, Mutex};

use kamski_auth::{MailOutboxPolicy, MailRelay, OutboundMail, RelayError, RelayGuard};
use kamski_stores::Clock as _;
use kamski_stores::{
    BodyRetention, ClaimDue, CorruptOutboxRow, FixedClock, InsertOutcome, MailMessage,
    MailOutboxStore, MemoryMailOutboxStore, OutboxEntry, OutboxStatus, Scope, StoreResult,
};

fn policy(retention: BodyRetention) -> MailOutboxPolicy {
    MailOutboxPolicy::new(1_000, 10_000, 60_000, 3, retention).unwrap()
}

fn fixture(retention: BodyRetention) -> (MemoryMailOutboxStore, Arc<FixedClock>, MailRelay) {
    let clock = Arc::new(FixedClock::new(1_000_000));
    let store = MemoryMailOutboxStore::with_clock(clock.clone());
    let relay_clock = clock.clone();
    let relay = MailRelay::new(
        Arc::new(store.clone()),
        policy(retention),
        Some(Scope::Process),
    )
    .unwrap()
    .with_clock(Arc::new(move || relay_clock.now_ms()));
    (store, clock, relay)
}

fn insert(store: &MemoryMailOutboxStore, key: &str) {
    store
        .insert_if_absent(key, MailMessage::new("a@example.com", "Hi", "secret body"))
        .unwrap();
}

#[test]
fn relay_sends_with_idempotency_key_and_clears_body() {
    let (store, _clock, relay) = fixture(BodyRetention::ClearOnTerminal);
    insert(&store, "welcome-1");
    let sent: Arc<Mutex<Vec<OutboundMail>>> = Arc::new(Mutex::new(Vec::new()));
    let sent_in = sent.clone();
    let report = relay
        .relay_once(&move |mail: &OutboundMail| {
            sent_in.lock().unwrap().push(mail.clone());
            Ok(())
        })
        .unwrap();
    assert_eq!(report.sent, 1);
    let sent = sent.lock().unwrap();
    assert_eq!(sent[0].idempotency_key, "welcome-1");
    assert_eq!(sent[0].attempt, 1);
    let entry = store.get_by_key("welcome-1").unwrap().unwrap();
    assert_eq!(entry.status, OutboxStatus::Sent);
    assert!(entry.body_cleared);
    assert_eq!(entry.message.body, "");

    // Nothing due: a second run claims nothing.
    let report = relay.relay_once(&|_: &OutboundMail| Ok(())).unwrap();
    assert_eq!(report.claimed, 0);
}

#[test]
fn failures_back_off_then_dead_letter() {
    let (store, clock, relay) = fixture(BodyRetention::ClearOnSent);
    insert(&store, "flaky-1");
    let failing = |_: &OutboundMail| Err("provider down".to_string());

    let report = relay.relay_once(&failing).unwrap();
    assert_eq!(report.failed, 1);
    let entry = store.get_by_key("flaky-1").unwrap().unwrap();
    assert_eq!(entry.attempts, 1);
    assert_eq!(entry.available_at_ms, 1_000_000 + 1_000, "base delay");

    // Not yet due.
    assert_eq!(relay.relay_once(&failing).unwrap().claimed, 0);

    clock.advance_ms(1_000);
    let report = relay.relay_once(&failing).unwrap();
    assert_eq!(report.failed, 1);
    let entry = store.get_by_key("flaky-1").unwrap().unwrap();
    assert_eq!(
        entry.available_at_ms,
        1_001_000 + 2_000,
        "base doubled per attempt"
    );

    clock.advance_ms(2_000);
    let report = relay.relay_once(&failing).unwrap();
    assert_eq!(report.dead_lettered, 1, "attempt budget spent");
    let entry = store.get_by_key("flaky-1").unwrap().unwrap();
    assert_eq!(entry.status, OutboxStatus::Dead);
    assert_eq!(entry.last_error.as_deref(), Some("provider down"));
    assert!(!entry.body_cleared, "clear-on-sent keeps dead bodies");
    assert!(store.requeue(entry.id).unwrap(), "body kept: requeueable");
    let report = relay.relay_once(&|_: &OutboundMail| Ok(())).unwrap();
    assert_eq!(report.sent, 1);
}

#[test]
fn backoff_is_capped() {
    let policy = MailOutboxPolicy::new(1_000, 2_500, 60_000, 9, BodyRetention::Retain).unwrap();
    assert_eq!(policy.backoff_ms(1), 1_000);
    assert_eq!(policy.backoff_ms(2), 2_000);
    assert_eq!(policy.backoff_ms(3), 2_500);
    assert_eq!(policy.backoff_ms(30), 2_500);
    assert!(MailOutboxPolicy::new(0, 1, 1, 1, BodyRetention::Retain).is_err());
    assert!(MailOutboxPolicy::new(2, 1, 1, 1, BodyRetention::Retain).is_err());
    assert!(MailOutboxPolicy::new(1, 1, 0, 1, BodyRetention::Retain).is_err());
    assert!(MailOutboxPolicy::new(1, 1, 1, 0, BodyRetention::Retain).is_err());
}

#[test]
fn guard_cancels_without_sending_and_guard_failure_counts() {
    let (store, clock, relay) = fixture(BodyRetention::ClearOnTerminal);
    insert(&store, "superseded-1");
    insert(&store, "guard-error-1");
    let relay = relay.with_guard(Arc::new(|entry: &OutboxEntry| {
        if entry.idempotency_key == "superseded-1" {
            Ok(RelayGuard::Cancel)
        } else {
            Err("guard lookup failed".to_string())
        }
    }));
    let report = relay
        .relay_once(&|_: &OutboundMail| panic!("guarded mail must not be sent"))
        .unwrap();
    assert_eq!(report.cancelled, 1);
    assert_eq!(report.failed, 1, "guard failure is a failed attempt");
    let cancelled = store.get_by_key("superseded-1").unwrap().unwrap();
    assert!(cancelled.body_cleared, "clear-on-terminal clears it");
    assert_eq!(
        cancelled.last_error.as_deref(),
        Some("cancelled by relay guard")
    );
    let failed = store.get_by_key("guard-error-1").unwrap().unwrap();
    assert_eq!(failed.status, OutboxStatus::Pending);
    assert_eq!(failed.available_at_ms, clock.now_ms() + 1_000);
}

/// A store that quarantines one corrupt row beside a readable
/// entry, like the SQLite claim does.
struct CorruptClaimStore {
    inner: MemoryMailOutboxStore,
}

impl MailOutboxStore for CorruptClaimStore {
    fn insert_if_absent(&self, key: &str, message: MailMessage) -> StoreResult<InsertOutcome> {
        self.inner.insert_if_absent(key, message)
    }
    fn claim_due(&self, holder: &str, lease_ms: u64, limit: usize) -> StoreResult<ClaimDue> {
        let mut claim = self.inner.claim_due(holder, lease_ms, limit)?;
        claim.corrupt.push(CorruptOutboxRow {
            id: 99,
            idempotency_key: Some("poison-1".to_string()),
            message: "headers is not JSON".to_string(),
        });
        Ok(claim)
    }
    fn mark_sent(&self, id: i64, holder: &str, retention: BodyRetention) -> StoreResult<bool> {
        self.inner.mark_sent(id, holder, retention)
    }
    fn record_failure(
        &self,
        id: i64,
        holder: &str,
        error: &str,
        retry_at_ms: Option<u64>,
        retention: BodyRetention,
    ) -> StoreResult<bool> {
        self.inner
            .record_failure(id, holder, error, retry_at_ms, retention)
    }
    fn cancel(&self, id: i64, retention: BodyRetention) -> StoreResult<bool> {
        self.inner.cancel(id, retention)
    }
    fn requeue(&self, id: i64) -> StoreResult<bool> {
        self.inner.requeue(id)
    }
    fn get(&self, id: i64) -> StoreResult<Option<OutboxEntry>> {
        self.inner.get(id)
    }
    fn get_by_key(&self, key: &str) -> StoreResult<Option<OutboxEntry>> {
        self.inner.get_by_key(key)
    }
    fn list(
        &self,
        status: Option<OutboxStatus>,
        limit: usize,
        offset: usize,
    ) -> StoreResult<Vec<OutboxEntry>> {
        self.inner.list(status, limit, offset)
    }
    fn scope(&self) -> Scope {
        Scope::Process
    }
    fn atomicity(&self) -> kamski_stores::Atomicity {
        kamski_stores::Atomicity::SingleProcess
    }
}

#[test]
fn corrupt_rows_are_reported_after_delivery() {
    let inner = MemoryMailOutboxStore::new();
    insert(&inner, "good-1");
    let relay = MailRelay::new(
        Arc::new(CorruptClaimStore {
            inner: inner.clone(),
        }),
        policy(BodyRetention::Retain),
        None,
    )
    .unwrap();
    let error = relay.relay_once(&|_: &OutboundMail| Ok(())).unwrap_err();
    match error {
        RelayError::CorruptRows { report, message } => {
            assert_eq!(report.sent, 1, "readable mail was delivered first");
            assert_eq!(report.corrupt.len(), 1);
            assert!(message.contains("99"), "{message}");
            assert!(message.contains("poison-1"), "{message}");
        }
        other => panic!("expected corrupt-row report, got {other}"),
    }
    assert_eq!(
        inner.get_by_key("good-1").unwrap().unwrap().status,
        OutboxStatus::Sent
    );
}

#[test]
fn scope_mismatch_is_a_declaration_error() {
    let store = MemoryMailOutboxStore::new();
    let Err(error) = MailRelay::new(
        Arc::new(store),
        policy(BodyRetention::Retain),
        Some(Scope::Shared),
    ) else {
        panic!("scope mismatch must be rejected");
    };
    assert!(error.0.contains("scope"), "{error}");
}
