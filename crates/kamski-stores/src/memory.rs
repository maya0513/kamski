//! The plain in-memory key/value store (S-02). Values are cloned in
//! and out, so callers can never mutate stored state through a
//! reference they hold; in Rust the clone boundary is the isolation
//! boundary (Q-13).

use crate::contract::{Entries, Scope, check_max_entries, lock};
use kamski_core::DeclarationError;
use std::sync::Mutex;

/// In-memory key/value store, process scope. When `max_entries` is
/// exceeded the oldest entry is evicted; re-setting an existing key
/// refreshes its position, reading does not.
pub struct MemoryStore<T: Clone> {
    max_entries: Option<usize>,
    entries: Mutex<Entries<T>>,
}

impl<T: Clone> MemoryStore<T> {
    pub fn new(max_entries: Option<usize>) -> Result<MemoryStore<T>, DeclarationError> {
        check_max_entries("memory store", max_entries)?;
        Ok(MemoryStore {
            max_entries,
            entries: Mutex::new(Entries::new()),
        })
    }

    pub fn scope(&self) -> Scope {
        Scope::Process
    }

    pub fn get(&self, key: &str) -> Option<T> {
        lock(&self.entries).get(key).cloned()
    }

    pub fn set(&self, key: &str, value: T) {
        let mut entries = lock(&self.entries);
        entries.upsert(key, value);
        entries.evict_to_cap(self.max_entries, 0, |_| None);
    }

    pub fn delete(&self, key: &str) {
        lock(&self.entries).remove(key);
    }

    pub fn len(&self) -> usize {
        lock(&self.entries).list.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

impl<T: Clone> std::fmt::Debug for MemoryStore<T> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MemoryStore")
            .field("max_entries", &self.max_entries)
            .field("len", &self.len())
            .finish()
    }
}
