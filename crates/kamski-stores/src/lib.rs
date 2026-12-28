//! Stores for kamski (Rust prototype): scope declarations and the
//! in-memory implementations. Values are cloned in and out, so callers
//! can never mutate stored state through a reference they hold.

use kamski_core::{DeclarationError, Value};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

/// Where a store's data lives. Scope is a property of the implementation,
/// declared by the store itself, not an option the application picks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    /// One process (in-memory).
    Process,
    /// One machine (e.g. a local database file).
    Host,
    /// Shared across machines (e.g. a hosted KV/database).
    Shared,
}

impl Scope {
    pub fn as_str(&self) -> &'static str {
        match self {
            Scope::Process => "process",
            Scope::Host => "host",
            Scope::Shared => "shared",
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    // Recover from poisoning instead of cascading a panic in one request
    // into every later store access; the data is plain values.
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// In-memory key/value store. When `max_entries` is exceeded the oldest
/// entry is evicted; re-setting an existing key refreshes its position,
/// reading does not.
pub struct MemoryStore<T: Clone> {
    max_entries: Option<usize>,
    // Oldest first.
    entries: Mutex<Vec<(String, T)>>,
}

impl<T: Clone> MemoryStore<T> {
    pub fn new(max_entries: Option<usize>) -> Result<MemoryStore<T>, DeclarationError> {
        if max_entries == Some(0) {
            return Err(DeclarationError(
                "memory store: max_entries must be a positive integer, got 0; \
                 declare at least 1 or pass None for no limit"
                    .to_string(),
            ));
        }
        Ok(MemoryStore {
            max_entries,
            entries: Mutex::new(Vec::new()),
        })
    }

    pub fn scope(&self) -> Scope {
        Scope::Process
    }

    pub fn get(&self, key: &str) -> Option<T> {
        lock(&self.entries)
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, value)| value.clone())
    }

    pub fn set(&self, key: &str, value: T) {
        let mut entries = lock(&self.entries);
        entries.retain(|(k, _)| k != key);
        entries.push((key.to_string(), value));
        if let Some(max) = self.max_entries {
            while entries.len() > max {
                entries.remove(0);
            }
        }
    }

    pub fn delete(&self, key: &str) {
        lock(&self.entries).retain(|(k, _)| k != key);
    }
}

impl<T: Clone> std::fmt::Debug for MemoryStore<T> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MemoryStore")
            .field("max_entries", &self.max_entries)
            .field("len", &lock(&self.entries).len())
            .finish()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct SessionRecord {
    pub data: Value,
    /// Epoch milliseconds at which the record expires, if it does.
    pub expires_at_ms: Option<u64>,
}

/// The session store contract. Implementations declare their `scope`;
/// a store without a scope declaration cannot implement this trait.
/// A store is retained by the session manager and used concurrently
/// from many threads, so it must be `Send + Sync`.
pub trait SessionStore: Send + Sync {
    fn get(&self, id: &str) -> Option<SessionRecord>;
    fn set(&self, id: &str, data: Value, ttl_seconds: Option<u64>);
    fn delete(&self, id: &str);
    fn scope(&self) -> Scope;
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// In-memory `SessionStore` (process scope). Expired records are never
/// returned from `get` and are dropped when noticed.
pub struct MemorySessionStore {
    inner: MemoryStore<SessionRecord>,
}

impl MemorySessionStore {
    pub fn new() -> MemorySessionStore {
        MemorySessionStore {
            inner: MemoryStore::new(None).expect("no limit is always valid"),
        }
    }

    pub fn with_max_entries(
        max_entries: Option<usize>,
    ) -> Result<MemorySessionStore, DeclarationError> {
        Ok(MemorySessionStore {
            inner: MemoryStore::new(max_entries)?,
        })
    }
}

impl std::fmt::Debug for MemorySessionStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MemorySessionStore")
            .field("inner", &self.inner)
            .finish()
    }
}

impl Default for MemorySessionStore {
    fn default() -> Self {
        Self::new()
    }
}

impl SessionStore for MemorySessionStore {
    fn get(&self, id: &str) -> Option<SessionRecord> {
        let record = self.inner.get(id)?;
        if let Some(expires_at_ms) = record.expires_at_ms
            && now_ms() >= expires_at_ms
        {
            self.inner.delete(id);
            return None;
        }
        Some(record)
    }

    fn set(&self, id: &str, data: Value, ttl_seconds: Option<u64>) {
        let expires_at_ms =
            ttl_seconds.map(|ttl| now_ms().saturating_add(ttl.saturating_mul(1000)));
        self.inner.set(
            id,
            SessionRecord {
                data,
                expires_at_ms,
            },
        );
    }

    fn delete(&self, id: &str) {
        self.inner.delete(id);
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }
}
