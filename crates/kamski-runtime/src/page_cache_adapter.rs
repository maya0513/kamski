//! The stores integration for page cache (spec F-22/F-36, S-09):
//! a `kamski-stores` `PageCacheStore` behind the frontend
//! `PageCacheBackend` seam, so the page-cache runtime can keep
//! rendered pages in the memory or SQLite store instead of the
//! frontend's own in-process backend.
//!
//! The two contracts differ in shape, and the adapter owns the
//! differences:
//!
//! - The frontend seam is infallible; the store is not. A store
//!   failure is never disguised as a hit or a stored entry: `get`
//!   answers a miss, `put` answers false, and the failure is kept
//!   for [`StorePageCacheBackend::last_error`]. A failed tag bump
//!   is the dangerous one — invalidation did not happen — so
//!   entries carrying a tag whose bump failed are not served
//!   until a later bump of that tag succeeds.
//! - The store snapshot is opaque and cannot be merged, but the
//!   frontend runtime merges declared-tag and dynamic-tag
//!   snapshots into one before `put`. The adapter therefore keeps
//!   its own tag-generation mirror: `tag_snapshot` and `bump_tags`
//!   update it, and `put` refuses an entry whose snapshot no
//!   longer matches the mirror (a tag bumped mid-render), which
//!   is observably the same as storing it stale — it is never
//!   served, and the next request re-renders. The store still
//!   records its own generations at `put` and checks them at
//!   `get`, so a bump applied directly to the store also
//!   invalidates; but a render that started before such a bypass
//!   bump can still be stored fresh, so bumps belong on the
//!   adapter (or `App::bump_cache_tags`), not on the raw store.
//! - The store entry has no status: only 200 responses are
//!   storable (spec F-36), so `get` reconstructs status 200 and
//!   `put` refuses anything else instead of dropping the status.
//! - The store measures TTL from its own clock; the frontend
//!   runtime supplies `now_ms`. The two must be the same epoch-ms
//!   source (both system time by default). `get` additionally
//!   refuses an entry expired at the supplied `now_ms`, and the
//!   stored entry's `stored_at_ms` is what `Age` counts from.
//! - Tracking more tags than the declared cap resets the mirror
//!   epoch (spec S-09 shape): snapshots from before the reset no
//!   longer store, and entries stored before it are not served.
//!
//! Scope is the store's own declaration (spec S-01); the adapter
//! exposes it and the app builder can check an expected scope
//! against it at declaration time.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use kamski_core::DeclarationError;
use kamski_frontend::{CachedPage, PageCacheBackend, TagSnapshot};
use kamski_stores::{PageCacheStore, Scope};

/// Default tracked-tag cap for the generation mirror, matching
/// the frontend memory backend's default.
pub const DEFAULT_MAX_TRACKED_TAGS: usize = 4096;

#[derive(Default)]
struct Mirror {
    epoch: u64,
    generations: HashMap<String, u64>,
    /// Tags whose last bump failed in the store; entries carrying
    /// one are not served until a bump of it succeeds.
    failed_bumps: HashSet<String>,
    /// After an epoch reset, entries stored at or before this
    /// watermark (set from the first `get` after the reset) are
    /// not served: they predate the reset.
    reset_watermark_ms: Option<u64>,
}

impl Mirror {
    fn track(&mut self, max_tracked_tags: usize, tags: &[String]) {
        let fresh = tags
            .iter()
            .filter(|tag| !self.generations.contains_key(*tag))
            .count();
        if self.generations.len() + fresh > max_tracked_tags && !self.generations.is_empty() {
            // Epoch reset: every generation dies. A batch larger
            // than the cap itself is still tracked after the
            // reset, so one page's tags never evict each other.
            self.epoch = self.epoch.wrapping_add(1);
            self.generations.clear();
            self.reset_watermark_ms = None;
        }
        for tag in tags {
            self.generations.entry(tag.clone()).or_insert(0);
        }
    }
}

/// A `PageCacheStore` presented as a frontend `PageCacheBackend`.
/// Clone the `Arc` before handing it to the app builder to keep
/// access to [`StorePageCacheBackend::last_error`].
pub struct StorePageCacheBackend {
    store: Arc<dyn PageCacheStore>,
    max_tracked_tags: usize,
    mirror: Mutex<Mirror>,
    last_error: Mutex<Option<String>>,
}

impl StorePageCacheBackend {
    pub fn new(store: Arc<dyn PageCacheStore>) -> StorePageCacheBackend {
        StorePageCacheBackend {
            store,
            max_tracked_tags: DEFAULT_MAX_TRACKED_TAGS,
            mirror: Mutex::new(Mirror::default()),
            last_error: Mutex::new(None),
        }
    }

    /// Declare how many tag generations the mirror tracks before
    /// an epoch reset. Zero is a declaration error: the cap is a
    /// budget, and a cache that tracks no tags cannot invalidate.
    pub fn with_max_tracked_tags(
        store: Arc<dyn PageCacheStore>,
        max_tracked_tags: usize,
    ) -> Result<StorePageCacheBackend, DeclarationError> {
        if max_tracked_tags == 0 {
            return Err(DeclarationError(
                "page cache adapter: max_tracked_tags must be a positive \
                 integer, got 0; declare how many tag generations to track \
                 before an epoch reset"
                    .to_string(),
            ));
        }
        Ok(StorePageCacheBackend {
            max_tracked_tags,
            ..StorePageCacheBackend::new(store)
        })
    }

    /// The store's self-declared scope (spec S-01).
    pub fn scope(&self) -> Scope {
        self.store.scope()
    }

    /// The most recent store failure the adapter absorbed, if
    /// any. The frontend seam cannot return errors, so this is
    /// where a failing store surfaces; a healthy cache leaves it
    /// `None`.
    pub fn last_error(&self) -> Option<String> {
        self.last_error.lock().expect("page cache lock").clone()
    }

    /// Tags whose invalidation failed and has not yet succeeded;
    /// entries carrying one are withheld from serving meanwhile.
    pub fn failed_bumps(&self) -> Vec<String> {
        let mirror = self.mirror.lock().expect("page cache lock");
        let mut tags: Vec<String> = mirror.failed_bumps.iter().cloned().collect();
        tags.sort();
        tags
    }

    fn record_error(&self, message: String) {
        *self.last_error.lock().expect("page cache lock") = Some(message);
    }
}

impl PageCacheBackend for StorePageCacheBackend {
    fn tag_snapshot(&self, tags: &[String]) -> TagSnapshot {
        // Register the tags store-side too, so the store's own
        // generation check at `get` covers them. A failure here
        // surfaces at `put`, which re-snapshots and refuses.
        if let Err(error) = self.store.tag_snapshot(&encode_all(tags)) {
            self.record_error(format!("page cache tag snapshot failed: {error}"));
        }
        let mut mirror = self.mirror.lock().expect("page cache lock");
        mirror.track(self.max_tracked_tags, tags);
        TagSnapshot {
            epoch: mirror.epoch,
            generations: tags
                .iter()
                .map(|tag| (tag.clone(), mirror.generations[tag]))
                .collect(),
        }
    }

    fn bump_tags(&self, tags: &[String]) {
        {
            let mut mirror = self.mirror.lock().expect("page cache lock");
            mirror.track(self.max_tracked_tags, tags);
            for tag in tags {
                *mirror.generations.entry(tag.clone()).or_insert(0) += 1;
            }
        }
        for tag in tags {
            match self.store.bump_tag(&encode(tag)) {
                Ok(()) => {
                    self.mirror
                        .lock()
                        .expect("page cache lock")
                        .failed_bumps
                        .remove(tag);
                }
                Err(error) => {
                    self.record_error(format!(
                        "page cache bump of tag {tag:?} failed: {error}; entries \
                         carrying it are withheld until a bump succeeds"
                    ));
                    self.mirror
                        .lock()
                        .expect("page cache lock")
                        .failed_bumps
                        .insert(tag.clone());
                }
            }
        }
    }

    fn get(&self, key: &str, now_ms: u64) -> Option<CachedPage> {
        let entry = match self.store.get(&encode(key)) {
            Ok(entry) => entry?,
            Err(error) => {
                self.record_error(format!("page cache get failed: {error}"));
                return None;
            }
        };
        if entry.expires_at_ms <= now_ms {
            return None;
        }
        let mut mirror = self.mirror.lock().expect("page cache lock");
        if mirror.epoch > 0 && mirror.reset_watermark_ms.is_none() {
            mirror.reset_watermark_ms = Some(now_ms);
        }
        if let Some(watermark) = mirror.reset_watermark_ms
            && entry.stored_at_ms <= watermark
        {
            return None;
        }
        let entry_tags: Vec<String> = entry.tags.iter().map(|tag| decode(tag)).collect();
        if entry_tags
            .iter()
            .any(|tag| mirror.failed_bumps.contains(tag))
        {
            return None;
        }
        Some(CachedPage {
            // Only 200 is ever stored (enforced in `put`).
            status: 200,
            headers: entry.headers,
            body: entry.body,
            stored_at_ms: entry.stored_at_ms,
            expires_at_ms: entry.expires_at_ms,
            snapshot: TagSnapshot {
                epoch: mirror.epoch,
                generations: entry_tags
                    .iter()
                    .map(|tag| {
                        (
                            tag.clone(),
                            mirror.generations.get(tag).copied().unwrap_or(0),
                        )
                    })
                    .collect(),
            },
        })
    }

    fn put(&self, key: &str, entry: CachedPage) -> bool {
        if entry.status != 200 {
            self.record_error(format!(
                "page cache put refused: status {} cannot be stored, only 200 \
                 responses are cached (spec F-36)",
                entry.status
            ));
            return false;
        }
        {
            let mirror = self.mirror.lock().expect("page cache lock");
            let current = entry.snapshot.epoch == mirror.epoch
                && entry
                    .snapshot
                    .generations
                    .iter()
                    .all(|(tag, generation)| mirror.generations.get(tag) == Some(generation));
            if !current {
                // A tag was bumped (or the epoch reset) while this
                // page rendered. Storing it stale and refusing to
                // store it are observably the same; refuse.
                return false;
            }
        }
        let ttl_ms = entry.expires_at_ms.saturating_sub(entry.stored_at_ms);
        if ttl_ms == 0 {
            return false;
        }
        let tags: Vec<String> = entry
            .snapshot
            .generations
            .iter()
            .map(|(tag, _)| tag.clone())
            .collect();
        let snapshot = match self.store.tag_snapshot(&encode_all(&tags)) {
            Ok(snapshot) => snapshot,
            Err(error) => {
                self.record_error(format!("page cache tag snapshot failed: {error}"));
                return false;
            }
        };
        match self
            .store
            .put(&encode(key), entry.body, entry.headers, ttl_ms, snapshot)
        {
            Ok(stored) => stored,
            Err(error) => {
                self.record_error(format!("page cache put failed: {error}"));
                false
            }
        }
    }
}

/// Percent-encode a key or tag for the store, whose keys must be
/// printable text: bytes outside printable ASCII, and `%` itself,
/// become `%XX`. Injective, so distinct keys stay distinct.
fn encode(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for byte in raw.bytes() {
        if (0x20..=0x7e).contains(&byte) && byte != b'%' {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn encode_all(raw: &[String]) -> Vec<String> {
    raw.iter().map(|value| encode(value)).collect()
}

/// Inverse of [`encode`]; a value that does not decode (written
/// to the store by someone else) passes through unchanged.
fn decode(encoded: &str) -> String {
    let bytes = encoded.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%'
            && index + 2 < bytes.len()
            && let (Some(high), Some(low)) = (
                (bytes[index + 1] as char).to_digit(16),
                (bytes[index + 2] as char).to_digit(16),
            )
        {
            out.push((high * 16 + low) as u8);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| encoded.to_string())
}
