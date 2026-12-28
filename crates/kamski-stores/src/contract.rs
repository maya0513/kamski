//! Contract vocabulary shared by every store (spec §4): scope and
//! atomicity self-declarations, argument validation, and the bounded
//! entry list the memory implementations share.

use crate::error::{StoreError, StoreResult};
use kamski_core::DeclarationError;
use std::sync::{Mutex, MutexGuard};

/// Where a store's data lives. Scope is a property of the
/// implementation, declared by the store itself, not an option the
/// application picks (S-01). A SQLite store on `:memory:` declares
/// `Process`; the same store on a file declares `Host`.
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

/// How wide an atomic step a store can make (A-18). Password
/// reset/change require `Transactional`; the mail outbox accepts
/// either. A store must declare honestly: a memory store is atomic
/// only inside its process, so it declares `SingleProcess` and is
/// rejected where `Transactional` is required instead of silently
/// weakening the guarantee.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Atomicity {
    SingleProcess,
    Transactional,
}

impl Atomicity {
    pub fn as_str(&self) -> &'static str {
        match self {
            Atomicity::SingleProcess => "single-process",
            Atomicity::Transactional => "transactional",
        }
    }
}

/// Reject a store whose declared scope does not match the scope the
/// framework was told to expect (deferred stores declare up front,
/// S-01). `store` names the declaration site in the message.
pub fn check_scope(store: &str, declared: Scope, actual: Scope) -> Result<(), DeclarationError> {
    if declared == actual {
        return Ok(());
    }
    Err(DeclarationError(format!(
        "{store}: declared scope is \"{}\" but the store itself declares \"{}\"; \
         a store cannot be re-scoped by declaration — fix the declared scope to \
         \"{}\" or supply a store whose data really lives at \"{}\" scope",
        declared.as_str(),
        actual.as_str(),
        actual.as_str(),
        declared.as_str(),
    )))
}

/// Reject a store that cannot make the atomic step a contract
/// requires (A-18).
pub fn require_atomicity(
    store: &str,
    required: Atomicity,
    actual: Atomicity,
) -> Result<(), DeclarationError> {
    if required == Atomicity::SingleProcess || actual == Atomicity::Transactional {
        return Ok(());
    }
    Err(DeclarationError(format!(
        "{store}: this contract requires atomicity \"transactional\" but the store \
         declares \"{}\"; its steps cannot be made atomic across processes, so it \
         is rejected rather than weakened — supply a transactional store \
         (e.g. the SQLite store on a file)",
        actual.as_str(),
    )))
}

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    // Recover from poisoning instead of cascading a panic in one
    // request into every later store access; the data is plain values.
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Validate a `max_entries` declaration (S-02: positive integer).
pub(crate) fn check_max_entries(
    store: &str,
    max_entries: Option<usize>,
) -> Result<(), DeclarationError> {
    if max_entries == Some(0) {
        return Err(DeclarationError(format!(
            "{store}: max_entries must be a positive integer, got 0; \
             declare at least 1 or pass None for no limit"
        )));
    }
    Ok(())
}

/// Validate a store key argument. Keys are opaque to the store, but
/// an empty or control-character key is always a caller bug, and
/// naming it here beats storing an unreachable entry.
pub(crate) fn check_key(store: &str, field: &str, key: &str) -> StoreResult<()> {
    if key.is_empty() {
        return Err(StoreError::invalid_argument(format!(
            "{store}: {field} must not be empty; pass the non-empty key the \
             entry is stored under"
        )));
    }
    if key.chars().any(|c| c.is_control()) {
        return Err(StoreError::invalid_argument(format!(
            "{store}: {field} {key:?} contains control characters; \
             keys must be printable text"
        )));
    }
    Ok(())
}

pub(crate) fn check_positive_ms(store: &str, field: &str, value: u64) -> StoreResult<()> {
    if value == 0 {
        return Err(StoreError::invalid_argument(format!(
            "{store}: {field} must be a positive number of milliseconds, got 0; \
             declare at least 1"
        )));
    }
    Ok(())
}

/// Bounded oldest-first entry list shared by the memory stores.
/// Insertion order is eviction order; re-setting a key refreshes its
/// position, reading does not (S-02).
pub(crate) struct Entries<T> {
    pub list: Vec<(String, T)>,
}

impl<T> Entries<T> {
    pub fn new() -> Entries<T> {
        Entries { list: Vec::new() }
    }

    pub fn get(&self, key: &str) -> Option<&T> {
        self.list.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    pub fn get_mut(&mut self, key: &str) -> Option<&mut T> {
        self.list.iter_mut().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    pub fn upsert(&mut self, key: &str, value: T) {
        self.list.retain(|(k, _)| k != key);
        self.list.push((key.to_string(), value));
    }

    pub fn remove(&mut self, key: &str) -> Option<T> {
        let pos = self.list.iter().position(|(k, _)| k == key)?;
        Some(self.list.remove(pos).1)
    }

    /// Drop entries expired at `now_ms` (expiry at or before now is
    /// invisible, S-02). `expiry` returns the entry's expiry, if any.
    pub fn sweep_expired(&mut self, now_ms: u64, expiry: impl Fn(&T) -> Option<u64>) {
        self.list
            .retain(|(_, v)| expiry(v).is_none_or(|e| e > now_ms));
    }

    /// Evict until within `max_entries`: expired entries first, then
    /// the entries closest to expiry (entries without expiry last,
    /// oldest first among equals). This is the cap rule for claim
    /// stores (S-04/S-05); plain stores pass an expiry of `None` for
    /// everything and get oldest-first eviction.
    pub fn evict_to_cap(
        &mut self,
        max_entries: Option<usize>,
        now_ms: u64,
        expiry: impl Fn(&T) -> Option<u64>,
    ) {
        let Some(max) = max_entries else { return };
        self.sweep_expired(now_ms, &expiry);
        while self.list.len() > max {
            // Closest expiry wins eviction; no expiry is farthest.
            let victim = self
                .list
                .iter()
                .enumerate()
                .min_by_key(|(_, (_, v))| expiry(v).unwrap_or(u64::MAX))
                .map(|(i, _)| i)
                .expect("list is non-empty while over cap");
            self.list.remove(victim);
        }
    }
}
