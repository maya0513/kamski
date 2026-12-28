//! Mail outbox store contract (A-17/A-18, S-07).
//!
//! Atomicity: claiming due entries under a lease is one atomic
//! step, so two relays never send the same entry while a lease is
//! live, and only the lease holder can record the outcome. Delivery
//! is at-least-once: a lease can expire during a slow send, so the
//! sender receives the idempotency key to pass to the provider.
//! Backoff and attempt budgets are relay policy; the store records
//! the transitions the relay decides (`record_failure` with a retry
//! time, or `None` for dead letter).

use crate::contract::{Atomicity, Scope};
use crate::error::{StoreError, StoreResult};

/// A mail message as stored. `body` is cleared per the declared
/// retention once the entry reaches a terminal state.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MailMessage {
    pub to: String,
    pub subject: String,
    pub body: String,
    pub headers: Vec<(String, String)>,
}

impl MailMessage {
    pub fn new(
        to: impl Into<String>,
        subject: impl Into<String>,
        body: impl Into<String>,
    ) -> MailMessage {
        MailMessage {
            to: to.into(),
            subject: subject.into(),
            body: body.into(),
            headers: Vec::new(),
        }
    }
}

/// What happens to the stored body (A-17). Mail carrying a secret,
/// such as a reset link, declares `ClearOnTerminal`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BodyRetention {
    /// Clear on sent, dead, and cancelled.
    ClearOnTerminal,
    /// Clear on sent; keep on dead/cancelled for inspection.
    ClearOnSent,
    /// Keep always.
    Retain,
}

impl BodyRetention {
    pub fn as_str(&self) -> &'static str {
        match self {
            BodyRetention::ClearOnTerminal => "clear-on-terminal",
            BodyRetention::ClearOnSent => "clear-on-sent",
            BodyRetention::Retain => "retain",
        }
    }

    pub(crate) fn clears_on(&self, status: OutboxStatus) -> bool {
        match self {
            BodyRetention::ClearOnTerminal => status.is_terminal(),
            BodyRetention::ClearOnSent => status == OutboxStatus::Sent,
            BodyRetention::Retain => false,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OutboxStatus {
    Pending,
    Sent,
    Dead,
    Cancelled,
}

impl OutboxStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            OutboxStatus::Pending => "pending",
            OutboxStatus::Sent => "sent",
            OutboxStatus::Dead => "dead",
            OutboxStatus::Cancelled => "cancelled",
        }
    }

    pub fn is_terminal(&self) -> bool {
        !matches!(self, OutboxStatus::Pending)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutboxEntry {
    pub id: i64,
    pub idempotency_key: String,
    /// `None` once the body has been cleared by retention; the rest
    /// of the message (recipient, subject, headers) is kept.
    pub message: MailMessage,
    pub body_cleared: bool,
    pub status: OutboxStatus,
    /// Delivery attempts started (incremented at claim).
    pub attempts: u32,
    pub created_at_ms: u64,
    /// Earliest time the entry may be claimed.
    pub available_at_ms: u64,
    pub lease_holder: Option<String>,
    pub lease_until_ms: Option<u64>,
    pub last_error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum InsertOutcome {
    Inserted(OutboxEntry),
    /// The key already existed; the existing entry, unchanged.
    Existing(OutboxEntry),
}

/// A stored row that cannot be read back. `claim_due` quarantines
/// it as a dead letter and reports it here instead of failing the
/// whole claim, so one poison row does not block later mail (A-17).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CorruptOutboxRow {
    pub id: i64,
    pub idempotency_key: Option<String>,
    pub message: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ClaimDue {
    pub claimed: Vec<OutboxEntry>,
    pub corrupt: Vec<CorruptOutboxRow>,
}

pub(crate) fn check_message(store: &str, message: &MailMessage) -> StoreResult<()> {
    if message.to.trim().is_empty() || message.to.chars().any(|c| c.is_control()) {
        return Err(StoreError::invalid_argument(format!(
            "{store}: mail recipient {:?} is empty or contains control \
             characters; pass the recipient address the mail is for",
            message.to
        )));
    }
    if message.subject.chars().any(|c| c.is_control()) {
        return Err(StoreError::invalid_argument(format!(
            "{store}: mail subject contains control characters; \
             subjects are a single printable line"
        )));
    }
    for (name, value) in &message.headers {
        if name.is_empty()
            || name.chars().any(|c| c.is_control() || c == ':')
            || value.chars().any(|c| c.is_control())
        {
            return Err(StoreError::invalid_argument(format!(
                "{store}: mail header {name:?} is not a valid (name, value) \
                 pair; header names carry no colon or control characters"
            )));
        }
    }
    Ok(())
}

/// The mail outbox store contract. `atomicity` is `Transactional`
/// or `SingleProcess` (memory); a store that cannot claim
/// atomically cannot implement this honestly and is rejected where
/// the relay receives it.
pub trait MailOutboxStore: Send + Sync {
    /// Insert under a caller-chosen idempotency key; inserting the
    /// same key again returns the existing entry (S-07).
    fn insert_if_absent(
        &self,
        idempotency_key: &str,
        message: MailMessage,
    ) -> StoreResult<InsertOutcome>;
    /// Atomically lease up to `limit` due pending entries to
    /// `holder` for `lease_ms`, incrementing their attempt counts.
    /// Corrupt due rows are quarantined as dead letters and
    /// reported in `ClaimDue::corrupt`, not claimed.
    fn claim_due(&self, holder: &str, lease_ms: u64, limit: usize) -> StoreResult<ClaimDue>;
    /// Record success. Only the lease holder can; returns `false`
    /// when the lease was lost (the outcome is not recorded).
    fn mark_sent(&self, id: i64, holder: &str, retention: BodyRetention) -> StoreResult<bool>;
    /// Record a failed attempt. `retry_at_ms` is when the entry
    /// becomes claimable again (relay-computed backoff), or `None`
    /// to dead-letter it. Holder-only, like `mark_sent`.
    fn record_failure(
        &self,
        id: i64,
        holder: &str,
        error: &str,
        retry_at_ms: Option<u64>,
        retention: BodyRetention,
    ) -> StoreResult<bool>;
    /// Cancel a pending entry that is not under a live lease
    /// (relay guard). Returns `false` for leased or terminal
    /// entries.
    fn cancel(&self, id: i64, retention: BodyRetention) -> StoreResult<bool>;
    /// Return a dead letter to pending under the same key, attempts
    /// reset. Returns `false` when not dead or its body was
    /// cleared (nothing left to send).
    fn requeue(&self, id: i64) -> StoreResult<bool>;
    fn get(&self, id: i64) -> StoreResult<Option<OutboxEntry>>;
    fn get_by_key(&self, idempotency_key: &str) -> StoreResult<Option<OutboxEntry>>;
    /// Entries oldest first, optionally filtered by status.
    fn list(
        &self,
        status: Option<OutboxStatus>,
        limit: usize,
        offset: usize,
    ) -> StoreResult<Vec<OutboxEntry>>;
    fn scope(&self) -> Scope;
    fn atomicity(&self) -> Atomicity;
}

/// Shared entry state so the memory password store can enqueue mail
/// into the same outbox the relay drains.
pub(crate) struct OutboxState {
    pub entries: Vec<OutboxEntry>,
    pub next_id: i64,
}

impl OutboxState {
    pub fn new() -> OutboxState {
        OutboxState {
            entries: Vec::new(),
            next_id: 1,
        }
    }

    pub fn insert_if_absent(
        &mut self,
        key: &str,
        message: MailMessage,
        now_ms: u64,
    ) -> InsertOutcome {
        if let Some(existing) = self.entries.iter().find(|e| e.idempotency_key == key) {
            return InsertOutcome::Existing(existing.clone());
        }
        let entry = OutboxEntry {
            id: self.next_id,
            idempotency_key: key.to_string(),
            message,
            body_cleared: false,
            status: OutboxStatus::Pending,
            attempts: 0,
            created_at_ms: now_ms,
            available_at_ms: now_ms,
            lease_holder: None,
            lease_until_ms: None,
            last_error: None,
        };
        self.next_id += 1;
        self.entries.push(entry.clone());
        InsertOutcome::Inserted(entry)
    }
}

pub(crate) fn apply_retention(entry: &mut OutboxEntry, retention: BodyRetention) {
    if retention.clears_on(entry.status) && !entry.body_cleared {
        entry.message.body.clear();
        entry.body_cleared = true;
    }
}
