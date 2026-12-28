//! Auth state store contract (S-06): one-time, expiring state for
//! OAuth `state`/PKCE and passkey challenges (A-19/A-20).
//! `take` is atomic: exactly one caller ever receives a value.

use crate::clock::{Clock, SystemClock};
use crate::contract::{Entries, Scope, check_key, check_max_entries, check_positive_ms, lock};
use crate::error::StoreResult;
use kamski_core::{DeclarationError, Value};
use std::sync::{Arc, Mutex};

struct AuthStateEntry {
    value: Value,
    expires_at_ms: u64,
}

/// The auth state store contract.
pub trait AuthStateStore: Send + Sync {
    /// Store `value` under `key` for `ttl_ms`, replacing any
    /// previous entry.
    fn put(&self, key: &str, value: Value, ttl_ms: u64) -> StoreResult<()>;
    /// Atomically remove and return the value; `None` when absent,
    /// expired, or already taken.
    fn take(&self, key: &str) -> StoreResult<Option<Value>>;
    fn scope(&self) -> Scope;
}

/// In-memory implementation (process scope). Expired entries are
/// swept on write; over the entry cap the entry closest to expiry
/// is evicted first.
pub struct MemoryAuthStateStore {
    max_entries: Option<usize>,
    clock: Arc<dyn Clock>,
    entries: Mutex<Entries<AuthStateEntry>>,
}

impl MemoryAuthStateStore {
    pub fn new() -> MemoryAuthStateStore {
        MemoryAuthStateStore::with_options(None, Arc::new(SystemClock))
            .expect("no limit is always valid")
    }

    pub fn with_options(
        max_entries: Option<usize>,
        clock: Arc<dyn Clock>,
    ) -> Result<MemoryAuthStateStore, DeclarationError> {
        check_max_entries("memory auth state store", max_entries)?;
        Ok(MemoryAuthStateStore {
            max_entries,
            clock,
            entries: Mutex::new(Entries::new()),
        })
    }
}

impl Default for MemoryAuthStateStore {
    fn default() -> Self {
        Self::new()
    }
}

impl AuthStateStore for MemoryAuthStateStore {
    fn put(&self, key: &str, value: Value, ttl_ms: u64) -> StoreResult<()> {
        check_key("auth state store", "key", key)?;
        check_positive_ms("auth state store", "ttl_ms", ttl_ms)?;
        let now = self.clock.now_ms();
        let mut entries = lock(&self.entries);
        entries.sweep_expired(now, |e| Some(e.expires_at_ms));
        entries.upsert(
            key,
            AuthStateEntry {
                value,
                expires_at_ms: now.saturating_add(ttl_ms),
            },
        );
        entries.evict_to_cap(self.max_entries, now, |e| Some(e.expires_at_ms));
        Ok(())
    }

    fn take(&self, key: &str) -> StoreResult<Option<Value>> {
        check_key("auth state store", "key", key)?;
        let now = self.clock.now_ms();
        let mut entries = lock(&self.entries);
        match entries.remove(key) {
            Some(entry) if entry.expires_at_ms > now => Ok(Some(entry.value)),
            _ => Ok(None),
        }
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }
}
