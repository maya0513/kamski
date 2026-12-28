//! Memory implementation of the mail outbox contract (process
//! scope, single-process atomicity).

use crate::clock::{Clock, SystemClock};
use crate::contract::{Atomicity, Scope, check_key, check_positive_ms, lock};
use crate::error::{StoreError, StoreResult};
use crate::mail_outbox::{
    BodyRetention, ClaimDue, InsertOutcome, MailMessage, MailOutboxStore, OutboxEntry, OutboxState,
    OutboxStatus, apply_retention, check_message,
};
use std::sync::{Arc, Mutex};

/// In-memory implementation (process scope, single-process
/// atomicity).
#[derive(Clone)]
pub struct MemoryMailOutboxStore {
    clock: Arc<dyn Clock>,
    pub(crate) state: Arc<Mutex<OutboxState>>,
}

impl MemoryMailOutboxStore {
    pub fn new() -> MemoryMailOutboxStore {
        MemoryMailOutboxStore::with_clock(Arc::new(SystemClock))
    }

    pub fn with_clock(clock: Arc<dyn Clock>) -> MemoryMailOutboxStore {
        MemoryMailOutboxStore {
            clock,
            state: Arc::new(Mutex::new(OutboxState::new())),
        }
    }
}

impl Default for MemoryMailOutboxStore {
    fn default() -> Self {
        Self::new()
    }
}

impl MailOutboxStore for MemoryMailOutboxStore {
    fn insert_if_absent(
        &self,
        idempotency_key: &str,
        message: MailMessage,
    ) -> StoreResult<InsertOutcome> {
        check_key("mail outbox store", "idempotency_key", idempotency_key)?;
        check_message("mail outbox store", &message)?;
        let now = self.clock.now_ms();
        Ok(lock(&self.state).insert_if_absent(idempotency_key, message, now))
    }

    fn claim_due(&self, holder: &str, lease_ms: u64, limit: usize) -> StoreResult<ClaimDue> {
        check_key("mail outbox store", "holder", holder)?;
        check_positive_ms("mail outbox store", "lease_ms", lease_ms)?;
        if limit == 0 {
            return Err(StoreError::invalid_argument(
                "mail outbox store: claim limit must be a positive integer, \
                 got 0; claim at least 1 entry or do not call claim_due",
            ));
        }
        let now = self.clock.now_ms();
        let mut state = lock(&self.state);
        let mut claimed = Vec::new();
        for entry in state.entries.iter_mut() {
            if claimed.len() >= limit {
                break;
            }
            let leased = entry.lease_until_ms.is_some_and(|until| until > now);
            if entry.status == OutboxStatus::Pending && entry.available_at_ms <= now && !leased {
                entry.attempts += 1;
                entry.lease_holder = Some(holder.to_string());
                entry.lease_until_ms = Some(now.saturating_add(lease_ms));
                claimed.push(entry.clone());
            }
        }
        Ok(ClaimDue {
            claimed,
            corrupt: Vec::new(),
        })
    }

    fn mark_sent(&self, id: i64, holder: &str, retention: BodyRetention) -> StoreResult<bool> {
        check_key("mail outbox store", "holder", holder)?;
        let mut state = lock(&self.state);
        let Some(entry) = state.entries.iter_mut().find(|e| e.id == id) else {
            return Ok(false);
        };
        if entry.status != OutboxStatus::Pending || entry.lease_holder.as_deref() != Some(holder) {
            return Ok(false);
        }
        entry.status = OutboxStatus::Sent;
        entry.lease_holder = None;
        entry.lease_until_ms = None;
        apply_retention(entry, retention);
        Ok(true)
    }

    fn record_failure(
        &self,
        id: i64,
        holder: &str,
        error: &str,
        retry_at_ms: Option<u64>,
        retention: BodyRetention,
    ) -> StoreResult<bool> {
        check_key("mail outbox store", "holder", holder)?;
        let mut state = lock(&self.state);
        let Some(entry) = state.entries.iter_mut().find(|e| e.id == id) else {
            return Ok(false);
        };
        if entry.status != OutboxStatus::Pending || entry.lease_holder.as_deref() != Some(holder) {
            return Ok(false);
        }
        entry.last_error = Some(error.to_string());
        entry.lease_holder = None;
        entry.lease_until_ms = None;
        match retry_at_ms {
            Some(at) => entry.available_at_ms = at,
            None => {
                entry.status = OutboxStatus::Dead;
                apply_retention(entry, retention);
            }
        }
        Ok(true)
    }

    fn cancel(&self, id: i64, retention: BodyRetention) -> StoreResult<bool> {
        let now = self.clock.now_ms();
        let mut state = lock(&self.state);
        let Some(entry) = state.entries.iter_mut().find(|e| e.id == id) else {
            return Ok(false);
        };
        let leased = entry.lease_until_ms.is_some_and(|until| until > now);
        if entry.status != OutboxStatus::Pending || leased {
            return Ok(false);
        }
        entry.status = OutboxStatus::Cancelled;
        entry.lease_holder = None;
        entry.lease_until_ms = None;
        apply_retention(entry, retention);
        Ok(true)
    }

    fn requeue(&self, id: i64) -> StoreResult<bool> {
        let now = self.clock.now_ms();
        let mut state = lock(&self.state);
        let Some(entry) = state.entries.iter_mut().find(|e| e.id == id) else {
            return Ok(false);
        };
        if entry.status != OutboxStatus::Dead || entry.body_cleared {
            return Ok(false);
        }
        entry.status = OutboxStatus::Pending;
        entry.attempts = 0;
        entry.available_at_ms = now;
        entry.lease_holder = None;
        entry.lease_until_ms = None;
        Ok(true)
    }

    fn get(&self, id: i64) -> StoreResult<Option<OutboxEntry>> {
        Ok(lock(&self.state)
            .entries
            .iter()
            .find(|e| e.id == id)
            .cloned())
    }

    fn get_by_key(&self, idempotency_key: &str) -> StoreResult<Option<OutboxEntry>> {
        check_key("mail outbox store", "idempotency_key", idempotency_key)?;
        Ok(lock(&self.state)
            .entries
            .iter()
            .find(|e| e.idempotency_key == idempotency_key)
            .cloned())
    }

    fn list(
        &self,
        status: Option<OutboxStatus>,
        limit: usize,
        offset: usize,
    ) -> StoreResult<Vec<OutboxEntry>> {
        Ok(lock(&self.state)
            .entries
            .iter()
            .filter(|e| status.is_none_or(|s| e.status == s))
            .skip(offset)
            .take(limit)
            .cloned()
            .collect())
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }

    fn atomicity(&self) -> Atomicity {
        Atomicity::SingleProcess
    }
}
