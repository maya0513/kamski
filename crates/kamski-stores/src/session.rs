//! Session store contract and its memory implementation.
//!
//! Atomicity: each call is one atomic step. In particular
//! `update_if_present` must not resurrect a record that was deleted
//! or expired concurrently (A-03): the existence check and the write
//! are the same step in implementations that override it.

use crate::clock::{Clock, SystemClock};
use crate::contract::{Entries, Scope, check_key, check_max_entries, lock};
use crate::error::StoreResult;
use kamski_core::{DeclarationError, Value};
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug, PartialEq)]
pub struct SessionRecord {
    pub data: Value,
    /// Epoch milliseconds at which the record expires, if it does.
    pub expires_at_ms: Option<u64>,
}

/// The session store contract. Implementations declare their
/// `scope`; a store without a scope declaration cannot implement
/// this trait. Every operation is fallible: a backend failure is a
/// `StoreError`, never an absent session (spec §9 revision), so the
/// session manager can fail closed instead of treating the request
/// as signed out. A store is retained by the session manager and
/// used concurrently from many threads, so it must be `Send + Sync`.
pub trait SessionStore: Send + Sync {
    /// The live record for `id`, or `None` when absent or expired.
    fn get(&self, id: &str) -> StoreResult<Option<SessionRecord>>;
    /// Store `data` under `id`, expiring after `ttl_seconds` when
    /// given. Replaces any existing record.
    fn set(&self, id: &str, data: Value, ttl_seconds: Option<u64>) -> StoreResult<()>;
    /// Remove the record. Deleting an absent id succeeds.
    fn delete(&self, id: &str) -> StoreResult<()>;
    fn scope(&self) -> Scope;

    /// Replace the record only if a live one exists, returning
    /// whether it did. The default is a get-then-set, which is *not*
    /// atomic against a concurrent delete; implementations that can
    /// do better (memory, SQLite) override it, and a custom store
    /// that cannot should still override it with its best atomic
    /// primitive rather than rely on the default under concurrency.
    fn update_if_present(
        &self,
        id: &str,
        data: Value,
        ttl_seconds: Option<u64>,
    ) -> StoreResult<bool> {
        if self.get(id)?.is_none() {
            return Ok(false);
        }
        self.set(id, data, ttl_seconds)?;
        Ok(true)
    }
}

/// In-memory `SessionStore` (process scope). Expired records are
/// never returned from `get` and are swept on write.
pub struct MemorySessionStore {
    max_entries: Option<usize>,
    clock: Arc<dyn Clock>,
    entries: Mutex<Entries<SessionRecord>>,
}

impl MemorySessionStore {
    pub fn new() -> MemorySessionStore {
        MemorySessionStore::with_options(None, Arc::new(SystemClock))
            .expect("no limit is always valid")
    }

    pub fn with_max_entries(
        max_entries: Option<usize>,
    ) -> Result<MemorySessionStore, DeclarationError> {
        MemorySessionStore::with_options(max_entries, Arc::new(SystemClock))
    }

    pub fn with_clock(clock: Arc<dyn Clock>) -> MemorySessionStore {
        MemorySessionStore::with_options(None, clock).expect("no limit is always valid")
    }

    pub fn with_options(
        max_entries: Option<usize>,
        clock: Arc<dyn Clock>,
    ) -> Result<MemorySessionStore, DeclarationError> {
        check_max_entries("memory session store", max_entries)?;
        Ok(MemorySessionStore {
            max_entries,
            clock,
            entries: Mutex::new(Entries::new()),
        })
    }

    fn expiry(&self, ttl_seconds: Option<u64>) -> Option<u64> {
        ttl_seconds.map(|ttl| self.clock.now_ms().saturating_add(ttl.saturating_mul(1000)))
    }
}

impl std::fmt::Debug for MemorySessionStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MemorySessionStore")
            .field("max_entries", &self.max_entries)
            .field("len", &lock(&self.entries).list.len())
            .finish()
    }
}

impl Default for MemorySessionStore {
    fn default() -> Self {
        Self::new()
    }
}

impl SessionStore for MemorySessionStore {
    fn get(&self, id: &str) -> StoreResult<Option<SessionRecord>> {
        check_key("session store", "id", id)?;
        let now = self.clock.now_ms();
        let mut entries = lock(&self.entries);
        let expired = matches!(
            entries.get(id).and_then(|r| r.expires_at_ms),
            Some(e) if e <= now
        );
        if expired {
            entries.remove(id);
            return Ok(None);
        }
        Ok(entries.get(id).cloned())
    }

    fn set(&self, id: &str, data: Value, ttl_seconds: Option<u64>) -> StoreResult<()> {
        check_key("session store", "id", id)?;
        let record = SessionRecord {
            data,
            expires_at_ms: self.expiry(ttl_seconds),
        };
        let mut entries = lock(&self.entries);
        entries.upsert(id, record);
        entries.evict_to_cap(self.max_entries, self.clock.now_ms(), |r| r.expires_at_ms);
        Ok(())
    }

    fn delete(&self, id: &str) -> StoreResult<()> {
        check_key("session store", "id", id)?;
        lock(&self.entries).remove(id);
        Ok(())
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }

    fn update_if_present(
        &self,
        id: &str,
        data: Value,
        ttl_seconds: Option<u64>,
    ) -> StoreResult<bool> {
        check_key("session store", "id", id)?;
        let now = self.clock.now_ms();
        let mut entries = lock(&self.entries);
        let live = matches!(
            entries.get(id),
            Some(r) if r.expires_at_ms.is_none_or(|e| e > now)
        );
        if !live {
            entries.remove(id);
            return Ok(false);
        }
        let record = SessionRecord {
            data,
            expires_at_ms: self.expiry(ttl_seconds),
        };
        entries.upsert(id, record);
        Ok(true)
    }
}
