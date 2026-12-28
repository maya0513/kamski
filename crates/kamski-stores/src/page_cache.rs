//! Page cache store contract (S-09, F-06/F-22): rendered pages
//! with a TTL, invalidated by tag generations.
//!
//! Invalidation is by generation, not by scanning entries: each tag
//! has a generation counter, an entry records the generations of
//! its tags when stored, and `bump_tag` makes every entry recorded
//! under an older generation stale. The runtime snapshots tag
//! generations before rendering (`tag_snapshot`) and stores with
//! that snapshot, so a bump during the render makes the stored
//! entry stale immediately instead of serving pre-bump content.
//! Tracking unbounded tags would grow without limit, so past the
//! declared tracked-tag cap the store resets its epoch: all entries
//! become stale and generations restart. An unreadable entry is a
//! cache miss and is removed, never an error (S-09).

use crate::clock::{Clock, SystemClock};
use crate::contract::{Scope, check_key, lock};
use crate::error::{StoreError, StoreResult};
use kamski_core::DeclarationError;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PageCacheEntry {
    pub body: Vec<u8>,
    pub headers: Vec<(String, String)>,
    pub stored_at_ms: u64,
    pub expires_at_ms: u64,
    pub tags: Vec<String>,
}

/// Tag generations at a point in time, plus the store epoch they
/// belong to. Opaque: obtain from `tag_snapshot`, hand to `put`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TagSnapshot {
    pub(crate) epoch: u64,
    pub(crate) generations: Vec<(String, u64)>,
}

impl TagSnapshot {
    pub fn tags(&self) -> Vec<String> {
        self.generations
            .iter()
            .map(|(tag, _)| tag.clone())
            .collect()
    }
}

pub(crate) fn check_tags(store: &str, tags: &[String]) -> StoreResult<Vec<String>> {
    let mut deduped: Vec<String> = Vec::new();
    for tag in tags {
        check_key(store, "tag", tag)?;
        if !deduped.contains(tag) {
            deduped.push(tag.clone());
        }
    }
    Ok(deduped)
}

/// The page cache store contract.
pub trait PageCacheStore: Send + Sync {
    /// The entry for `key` when present, unexpired, and recorded
    /// under current tag generations; otherwise `None`.
    fn get(&self, key: &str) -> StoreResult<Option<PageCacheEntry>>;
    /// Current generations for `tags`, to store with after a render.
    fn tag_snapshot(&self, tags: &[String]) -> StoreResult<TagSnapshot>;
    /// Store a rendered page for `ttl_ms` under the snapshot's tags.
    /// Returns `false` when the entry exceeds the byte cap and was
    /// not stored (the page is still served by the caller).
    fn put(
        &self,
        key: &str,
        body: Vec<u8>,
        headers: Vec<(String, String)>,
        ttl_ms: u64,
        snapshot: TagSnapshot,
    ) -> StoreResult<bool>;
    /// Invalidate every entry recorded under `tag`.
    fn bump_tag(&self, tag: &str) -> StoreResult<()>;
    fn delete(&self, key: &str) -> StoreResult<bool>;
    fn scope(&self) -> Scope;
}

struct StoredPage {
    entry: PageCacheEntry,
    epoch: u64,
    generations: Vec<(String, u64)>,
    size_bytes: u64,
}

struct PageCacheState {
    epoch: u64,
    generations: HashMap<String, u64>,
    // Oldest first.
    pages: Vec<(String, StoredPage)>,
    total_bytes: u64,
}

impl PageCacheState {
    fn generation(&mut self, tag: &str, max_tracked_tags: usize) -> u64 {
        if let Some(generation) = self.generations.get(tag) {
            return *generation;
        }
        if self.generations.len() >= max_tracked_tags {
            // Epoch reset: everything recorded so far is stale.
            self.epoch = self.epoch.wrapping_add(1);
            self.generations.clear();
            self.pages.clear();
            self.total_bytes = 0;
        }
        self.generations.insert(tag.to_string(), 0);
        0
    }

    fn is_fresh(&self, page: &StoredPage, now_ms: u64) -> bool {
        page.epoch == self.epoch
            && page.entry.expires_at_ms > now_ms
            && page
                .generations
                .iter()
                .all(|(tag, generation)| self.generations.get(tag) == Some(generation))
    }
}

/// In-memory implementation (process scope) with a byte cap
/// (oldest entries evicted) and a tracked-tag cap (epoch reset).
pub struct MemoryPageCacheStore {
    max_bytes: u64,
    max_tracked_tags: usize,
    clock: Arc<dyn Clock>,
    state: Mutex<PageCacheState>,
}

impl MemoryPageCacheStore {
    pub fn new(max_bytes: u64, max_tracked_tags: usize) -> Result<Self, DeclarationError> {
        MemoryPageCacheStore::with_clock(max_bytes, max_tracked_tags, Arc::new(SystemClock))
    }

    pub fn with_clock(
        max_bytes: u64,
        max_tracked_tags: usize,
        clock: Arc<dyn Clock>,
    ) -> Result<Self, DeclarationError> {
        if max_bytes == 0 {
            return Err(DeclarationError(
                "memory page cache store: max_bytes must be a positive integer, \
                 got 0; declare the byte budget the cache may hold"
                    .to_string(),
            ));
        }
        if max_tracked_tags == 0 {
            return Err(DeclarationError(
                "memory page cache store: max_tracked_tags must be a positive \
                 integer, got 0; declare how many tag generations to track \
                 before an epoch reset"
                    .to_string(),
            ));
        }
        Ok(MemoryPageCacheStore {
            max_bytes,
            max_tracked_tags,
            clock,
            state: Mutex::new(PageCacheState {
                epoch: 0,
                generations: HashMap::new(),
                pages: Vec::new(),
                total_bytes: 0,
            }),
        })
    }
}

impl PageCacheStore for MemoryPageCacheStore {
    fn get(&self, key: &str) -> StoreResult<Option<PageCacheEntry>> {
        check_key("page cache store", "key", key)?;
        let now = self.clock.now_ms();
        let mut state = lock(&self.state);
        let Some(pos) = state.pages.iter().position(|(k, _)| k == key) else {
            return Ok(None);
        };
        if !state.is_fresh(&state.pages[pos].1, now) {
            let (_, page) = state.pages.remove(pos);
            state.total_bytes -= page.size_bytes;
            return Ok(None);
        }
        Ok(Some(state.pages[pos].1.entry.clone()))
    }

    fn tag_snapshot(&self, tags: &[String]) -> StoreResult<TagSnapshot> {
        let tags = check_tags("page cache store", tags)?;
        let mut state = lock(&self.state);
        let generations = tags
            .iter()
            .map(|tag| (tag.clone(), state.generation(tag, self.max_tracked_tags)))
            .collect();
        Ok(TagSnapshot {
            epoch: state.epoch,
            generations,
        })
    }

    fn put(
        &self,
        key: &str,
        body: Vec<u8>,
        headers: Vec<(String, String)>,
        ttl_ms: u64,
        snapshot: TagSnapshot,
    ) -> StoreResult<bool> {
        check_key("page cache store", "key", key)?;
        if ttl_ms == 0 {
            return Err(StoreError::invalid_argument(
                "page cache store: ttl_ms must be a positive number of \
                 milliseconds, got 0; declare how long the page may be served \
                 from cache",
            ));
        }
        let size_bytes = body.len() as u64
            + headers
                .iter()
                .map(|(n, v)| (n.len() + v.len()) as u64)
                .sum::<u64>();
        if size_bytes > self.max_bytes {
            return Ok(false);
        }
        let now = self.clock.now_ms();
        let mut state = lock(&self.state);
        if let Some(pos) = state.pages.iter().position(|(k, _)| k == key) {
            let (_, old) = state.pages.remove(pos);
            state.total_bytes -= old.size_bytes;
        }
        state.pages.push((
            key.to_string(),
            StoredPage {
                entry: PageCacheEntry {
                    body,
                    headers,
                    stored_at_ms: now,
                    expires_at_ms: now.saturating_add(ttl_ms),
                    tags: snapshot.tags(),
                },
                epoch: snapshot.epoch,
                generations: snapshot.generations,
                size_bytes,
            },
        ));
        state.total_bytes += size_bytes;
        while state.total_bytes > self.max_bytes && state.pages.len() > 1 {
            let (_, evicted) = state.pages.remove(0);
            state.total_bytes -= evicted.size_bytes;
        }
        Ok(true)
    }

    fn bump_tag(&self, tag: &str) -> StoreResult<()> {
        check_key("page cache store", "tag", tag)?;
        let mut state = lock(&self.state);
        let generation = state.generation(tag, self.max_tracked_tags);
        state
            .generations
            .insert(tag.to_string(), generation.wrapping_add(1));
        Ok(())
    }

    fn delete(&self, key: &str) -> StoreResult<bool> {
        check_key("page cache store", "key", key)?;
        let mut state = lock(&self.state);
        let Some(pos) = state.pages.iter().position(|(k, _)| k == key) else {
            return Ok(false);
        };
        let (_, page) = state.pages.remove(pos);
        state.total_bytes -= page.size_bytes;
        Ok(true)
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }
}
