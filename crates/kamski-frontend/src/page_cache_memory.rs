//! In-process [`PageCacheBackend`]: byte-capped entries with
//! oldest-first eviction, tag generations, and epoch reset when the
//! tracked-tag cap is exceeded (spec S-09 shape).

use crate::page_cache::{CachedPage, PageCacheBackend, TagSnapshot};
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

#[derive(Default)]
struct MemoryState {
    entries: HashMap<String, CachedPage>,
    order: VecDeque<String>,
    bytes: usize,
    generations: HashMap<String, u64>,
    epoch: u64,
}

pub struct MemoryPageCacheBackend {
    state: Mutex<MemoryState>,
    max_bytes: usize,
    max_tracked_tags: usize,
}

impl MemoryPageCacheBackend {
    pub fn new(max_bytes: usize, max_tracked_tags: usize) -> MemoryPageCacheBackend {
        let state = Mutex::new(MemoryState::default());
        MemoryPageCacheBackend {
            state,
            max_bytes,
            max_tracked_tags,
        }
    }

    fn track(state: &mut MemoryState, max_tracked_tags: usize, tags: &[String]) {
        let fresh = tags
            .iter()
            .filter(|tag| !state.generations.contains_key(*tag))
            .count();
        if state.generations.len() + fresh > max_tracked_tags && !state.generations.is_empty() {
            // Epoch reset: every entry and generation dies. A batch
            // larger than the cap itself is still tracked after the
            // reset, so one page's tags never evict each other.
            state.epoch = state.epoch.wrapping_add(1);
            state.generations.clear();
            state.entries.clear();
            state.order.clear();
            state.bytes = 0;
        }
        for tag in tags {
            state.generations.entry(tag.clone()).or_insert(0);
        }
    }
}

impl Default for MemoryPageCacheBackend {
    fn default() -> MemoryPageCacheBackend {
        MemoryPageCacheBackend::new(16 * 1024 * 1024, 4096)
    }
}

impl PageCacheBackend for MemoryPageCacheBackend {
    fn tag_snapshot(&self, tags: &[String]) -> TagSnapshot {
        let mut state = self.state.lock().expect("page cache lock");
        Self::track(&mut state, self.max_tracked_tags, tags);
        TagSnapshot {
            epoch: state.epoch,
            generations: tags
                .iter()
                .map(|tag| (tag.clone(), state.generations[tag]))
                .collect(),
        }
    }

    fn bump_tags(&self, tags: &[String]) {
        let mut state = self.state.lock().expect("page cache lock");
        Self::track(&mut state, self.max_tracked_tags, tags);
        for tag in tags {
            *state.generations.entry(tag.clone()).or_insert(0) += 1;
        }
    }

    fn get(&self, key: &str, now_ms: u64) -> Option<CachedPage> {
        let mut state = self.state.lock().expect("page cache lock");
        let entry = state.entries.get(key)?.clone();
        let fresh = now_ms < entry.expires_at_ms
            && entry.snapshot.epoch == state.epoch
            && entry
                .snapshot
                .generations
                .iter()
                .all(|(tag, generation)| state.generations.get(tag) == Some(generation));
        if fresh {
            Some(entry)
        } else {
            if let Some(removed) = state.entries.remove(key) {
                state.bytes -= removed.body.len();
            }
            None
        }
    }

    fn put(&self, key: &str, entry: CachedPage) -> bool {
        if entry.body.len() > self.max_bytes {
            return false;
        }
        let mut state = self.state.lock().expect("page cache lock");
        if let Some(replaced) = state.entries.remove(key) {
            state.bytes -= replaced.body.len();
            state.order.retain(|existing| existing != key);
        }
        while state.bytes + entry.body.len() > self.max_bytes {
            let Some(oldest) = state.order.pop_front() else {
                break;
            };
            if let Some(evicted) = state.entries.remove(&oldest) {
                state.bytes -= evicted.body.len();
            }
        }
        state.bytes += entry.body.len();
        state.order.push_back(key.to_string());
        state.entries.insert(key.to_string(), entry);
        true
    }
}
