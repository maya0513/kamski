//! Page-cache runtime (spec F-06 declaration, F-22 runtime, S-09
//! store shape): tag-generation snapshots over a backend seam.
//!
//! The seam is defined here, not imported from the stores crate;
//! wiring `kamski-stores`' `PageCacheStore` behind it is the next
//! stage. `MemoryPageCacheBackend` implements the same contract.
//!
//! Contract (mirrors S-09): a generation snapshot of the declared
//! tags is taken *before* rendering and stored with the entry, so a
//! tag bumped mid-render makes it stale immediately. A lookup serves
//! only unexpired entries whose generations still match; stale
//! entries are never served (no stale-while-revalidate). Tracking
//! more tags than the cap resets the epoch, invalidating everything.
//!
//! Exclusions, decided before any lookup: non-GET/HEAD, any query
//! string, `cookie`/`authorization` requests, and
//! `cache-control: no-cache`/`no-store` bypass entirely. Only 200
//! responses without `set-cookie` or `no-store`/`private` store.
//! Dispatch does not call this yet: cached documents must not reuse
//! a per-request CSP nonce, so integration needs a nonce-free path.

use crate::ctx::PageError;
use crate::decl::PageCache;
use kamski_core::{Method, Params, Request, Response};
use std::sync::Arc;

/// Tag generations at a point in time, plus the backend epoch.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TagSnapshot {
    pub epoch: u64,
    pub generations: Vec<(String, u64)>,
}

#[derive(Clone, Debug)]
pub struct CachedPage {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    pub stored_at_ms: u64,
    pub expires_at_ms: u64,
    pub snapshot: TagSnapshot,
}

/// The backend seam. `get` returns an entry only when it is
/// unexpired at `now_ms` and its snapshot generations still match;
/// anything else is a miss. `put` returns whether the entry was
/// stored (byte cap exceeded entries are refused, not truncated).
pub trait PageCacheBackend: Send + Sync {
    fn tag_snapshot(&self, tags: &[String]) -> TagSnapshot;
    fn bump_tags(&self, tags: &[String]);
    fn get(&self, key: &str, now_ms: u64) -> Option<CachedPage>;
    fn put(&self, key: &str, entry: CachedPage) -> bool;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CacheDisposition {
    Hit,
    Miss,
    Bypass,
}

impl CacheDisposition {
    pub fn as_str(&self) -> &'static str {
        match self {
            CacheDisposition::Hit => "hit",
            CacheDisposition::Miss => "miss",
            CacheDisposition::Bypass => "bypass",
        }
    }
}

pub struct CacheServe {
    pub response: Response,
    pub disposition: CacheDisposition,
}

/// What a render produced: the response plus any dynamic cache tags
/// discovered while rendering (validated like declared tags).
pub struct RenderedPage {
    pub response: Response,
    pub dynamic_tags: Vec<String>,
}

impl RenderedPage {
    pub fn new(response: Response) -> RenderedPage {
        RenderedPage {
            response,
            dynamic_tags: Vec::new(),
        }
    }

    pub fn with_tags(response: Response, tags: Vec<String>) -> RenderedPage {
        RenderedPage {
            response,
            dynamic_tags: tags,
        }
    }
}

pub struct PageCacheRuntime {
    backend: Arc<dyn PageCacheBackend>,
}

impl PageCacheRuntime {
    pub fn new(backend: Arc<dyn PageCacheBackend>) -> PageCacheRuntime {
        PageCacheRuntime { backend }
    }

    pub fn bump_tags(&self, tags: &[String]) {
        self.backend.bump_tags(tags);
    }

    /// Serve one request for a cache-declared page. `render` runs at
    /// most once, and only on miss or bypass. `now_ms` is supplied
    /// by the caller so the runtime stays a pure function of time.
    pub fn serve<F>(
        &self,
        declaration: &PageCache,
        params: &Params,
        request: &Request,
        now_ms: u64,
        render: F,
    ) -> Result<CacheServe, PageError>
    where
        F: FnOnce() -> Result<RenderedPage, PageError>,
    {
        if bypass_reason(request).is_some() {
            let rendered = render()?;
            return Ok(serve_response(
                rendered.response,
                request,
                CacheDisposition::Bypass,
                None,
            ));
        }
        let key = cache_key(declaration, request);
        if let Some(entry) = self.backend.get(&key, now_ms) {
            let age_seconds = now_ms.saturating_sub(entry.stored_at_ms) / 1000;
            let response = Response {
                status: entry.status,
                headers: entry.headers,
                body: entry.body,
            };
            return Ok(serve_response(
                response,
                request,
                CacheDisposition::Hit,
                Some(age_seconds),
            ));
        }
        let declared_tags = declaration.expand_tags(params)?;
        let snapshot = self.backend.tag_snapshot(&declared_tags);
        let rendered = render()?;
        let response = rendered.response.clone();
        if storable(&rendered.response) {
            let snapshot = self.merge_dynamic(snapshot, &rendered.dynamic_tags)?;
            self.backend.put(
                &key,
                CachedPage {
                    status: rendered.response.status,
                    headers: rendered
                        .response
                        .headers
                        .into_iter()
                        .filter(|(name, _)| {
                            !name.eq_ignore_ascii_case("x-kamski-cache")
                                && !name.eq_ignore_ascii_case("age")
                        })
                        .collect(),
                    body: rendered.response.body,
                    stored_at_ms: now_ms,
                    expires_at_ms: now_ms
                        .saturating_add(declaration.ttl_seconds().saturating_mul(1000)),
                    snapshot,
                },
            );
        }
        Ok(serve_response(
            response,
            request,
            CacheDisposition::Miss,
            None,
        ))
    }

    /// Dynamic tags are known only after rendering, so their
    /// generations are snapshotted at store time: a bump of a
    /// dynamic tag *during* its own render is not observed. Declared
    /// tags keep their pre-render snapshot.
    fn merge_dynamic(
        &self,
        mut snapshot: TagSnapshot,
        dynamic_tags: &[String],
    ) -> Result<TagSnapshot, PageError> {
        let mut fresh: Vec<String> = Vec::new();
        for tag in dynamic_tags {
            if tag.trim().is_empty() || tag.len() > 256 {
                return Err(PageError::Error(format!(
                    "dynamic cache tag {tag:?} is empty or exceeds 256 bytes"
                )));
            }
            if !snapshot.generations.iter().any(|(known, _)| known == tag) && !fresh.contains(tag) {
                fresh.push(tag.clone());
            }
        }
        if !fresh.is_empty() {
            let extra = self.backend.tag_snapshot(&fresh);
            if extra.epoch != snapshot.epoch {
                // Epoch reset during render: store under the new
                // epoch with fresh generations for every tag.
                let all: Vec<String> = snapshot
                    .generations
                    .iter()
                    .map(|(tag, _)| tag.clone())
                    .chain(fresh)
                    .collect();
                return Ok(self.backend.tag_snapshot(&all));
            }
            snapshot.generations.extend(extra.generations);
        }
        Ok(snapshot)
    }
}

/// Why a request must not touch the cache, if it must not.
pub fn bypass_reason(request: &Request) -> Option<&'static str> {
    if !matches!(request.method, Method::Get | Method::Head) {
        return Some("method");
    }
    if !request.query.is_empty() {
        return Some("query");
    }
    if request.header("cookie").is_some() || request.header("authorization").is_some() {
        return Some("credentials");
    }
    if let Some(control) = request.header("cache-control") {
        let control = control.to_ascii_lowercase();
        if control.contains("no-cache") || control.contains("no-store") {
            return Some("cache-control");
        }
    }
    None
}

/// The cache key: path plus one length-prefixed component per
/// declared vary dimension, so values cannot collide across
/// dimensions and a missing header differs from an empty one.
pub fn cache_key(declaration: &PageCache, request: &Request) -> String {
    let mut key = format!("v1\n{}", request.path);
    for header in declaration.vary_headers() {
        match request.header(header) {
            Some(value) => key.push_str(&format!("\n{header}={}:{value}", value.len())),
            None => key.push_str(&format!("\n{header}=-1:")),
        }
    }
    key
}

fn storable(response: &Response) -> bool {
    if response.status != 200 {
        return false;
    }
    if response.header("set-cookie").is_some() {
        return false;
    }
    if let Some(control) = response.header("cache-control") {
        let control = control.to_ascii_lowercase();
        if control.contains("no-store") || control.contains("private") {
            return false;
        }
    }
    true
}

fn serve_response(
    mut response: Response,
    request: &Request,
    disposition: CacheDisposition,
    age_seconds: Option<u64>,
) -> CacheServe {
    response.set_header("x-kamski-cache", disposition.as_str());
    if let Some(age) = age_seconds {
        response.set_header("age", age.to_string());
    }
    if request.method == Method::Head {
        response.body = Vec::new();
    }
    CacheServe {
        response,
        disposition,
    }
}
