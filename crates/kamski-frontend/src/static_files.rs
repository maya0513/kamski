//! Static-file resolver (spec F-19, Q-21 ruling): a pure judgment
//! over a supply trait. The transport supplies `path -> (bytes,
//! content-type)`; this module owns MIME typing, cache and header
//! rules, the SVG sandbox, traversal refusal, candidate probing, and
//! the bounded probe cache. Filesystem or embedded supply is the
//! transport's job.
//!
use crate::declaration_error;
use crate::static_path::{candidates, mime_for_path, normalize_content_type, normalize_path};
use kamski_core::{DeclarationError, Method, Response};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};

/// One supplied asset. `content_type` may be omitted, in which case
/// the resolver types the asset from its extension.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StaticAsset {
    pub bytes: Vec<u8>,
    pub content_type: Option<String>,
}

impl StaticAsset {
    pub fn new(bytes: Vec<u8>) -> StaticAsset {
        StaticAsset {
            bytes,
            content_type: None,
        }
    }

    pub fn typed(bytes: Vec<u8>, content_type: &str) -> StaticAsset {
        StaticAsset {
            bytes,
            content_type: Some(content_type.to_string()),
        }
    }
}

/// The supply seam: exact candidate path in, asset or miss out.
pub trait StaticFileSource: Send + Sync {
    fn load(&self, path: &str) -> Option<StaticAsset>;
}

impl<F> StaticFileSource for F
where
    F: Fn(&str) -> Option<StaticAsset> + Send + Sync,
{
    fn load(&self, path: &str) -> Option<StaticAsset> {
        self(path)
    }
}

/// A user header rule (spec F-19). The pattern is an absolute path
/// whose segments are literals, `:name` placeholders (one segment),
/// or a trailing `*` splat (the rest). Header values may reference
/// `:name` and `:splat`. Rules apply in declaration order; a later
/// rule wins per header name.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HeaderRule {
    pub pattern: String,
    pub headers: Vec<(String, String)>,
    /// Drop managed headers (`cache-control`) instead of merging.
    pub detach: bool,
}

impl HeaderRule {
    pub fn new(pattern: &str, headers: Vec<(&str, &str)>) -> HeaderRule {
        HeaderRule {
            pattern: pattern.to_string(),
            headers: headers
                .into_iter()
                .map(|(name, value)| (name.to_ascii_lowercase(), value.to_string()))
                .collect(),
            detach: false,
        }
    }

    pub fn detach(mut self) -> HeaderRule {
        self.detach = true;
        self
    }
}

#[derive(Clone, Debug)]
pub struct StaticResolverConfig {
    /// Probe-cache byte cap. Assets larger than this are served but
    /// not cached; `0` disables caching (every request probes).
    pub cache_max_bytes: usize,
    /// `max-age` for non-HTML, non-fingerprinted assets.
    pub default_max_age_seconds: u64,
    pub header_rules: Vec<HeaderRule>,
}

impl Default for StaticResolverConfig {
    fn default() -> StaticResolverConfig {
        StaticResolverConfig {
            cache_max_bytes: 8 * 1024 * 1024,
            default_max_age_seconds: 3600,
            header_rules: Vec::new(),
        }
    }
}

struct Cached {
    bytes: Vec<u8>,
    content_type: String,
    served_path: String,
}

#[derive(Default)]
struct ProbeCache {
    entries: HashMap<String, Option<Arc<Cached>>>,
    order: VecDeque<String>,
    bytes: usize,
}

pub struct StaticResolver {
    source: Arc<dyn StaticFileSource>,
    config: StaticResolverConfig,
    cache: Mutex<ProbeCache>,
}

impl StaticResolver {
    pub fn new(
        source: Arc<dyn StaticFileSource>,
        config: StaticResolverConfig,
    ) -> Result<StaticResolver, DeclarationError> {
        for rule in &config.header_rules {
            validate_rule(rule)?;
        }
        Ok(StaticResolver {
            source,
            config,
            cache: Mutex::new(ProbeCache::default()),
        })
    }

    /// Resolve a request path to a response, or `None` to fall
    /// through to middleware/pages. `path` carries no query string.
    pub fn resolve(&self, method: Method, path: &str) -> Option<Response> {
        if !matches!(method, Method::Get | Method::Head) {
            return None;
        }
        let normalized = normalize_path(path)?;
        let cached = self.probe(&normalized)?;
        Some(self.respond(method, &normalized, &cached))
    }

    fn probe(&self, path: &str) -> Option<Arc<Cached>> {
        if self.config.cache_max_bytes > 0 {
            let cache = self.cache.lock().expect("probe cache lock");
            if let Some(entry) = cache.entries.get(path) {
                return entry.clone();
            }
        }
        let found = candidates(path).into_iter().find_map(|candidate| {
            self.source.load(&candidate).map(|asset| {
                let content_type = asset
                    .content_type
                    .as_deref()
                    .and_then(normalize_content_type)
                    .unwrap_or_else(|| mime_for_path(&candidate).to_string());
                Arc::new(Cached {
                    bytes: asset.bytes,
                    content_type,
                    served_path: candidate,
                })
            })
        });
        if self.config.cache_max_bytes > 0 {
            self.store(path, found.clone());
        }
        found
    }

    fn store(&self, path: &str, found: Option<Arc<Cached>>) {
        let size = found.as_ref().map_or(0, |entry| entry.bytes.len());
        if size > self.config.cache_max_bytes {
            return; // served uncached; the miss is not recorded either
        }
        let mut cache = self.cache.lock().expect("probe cache lock");
        if cache.entries.contains_key(path) {
            return;
        }
        while cache.bytes + size > self.config.cache_max_bytes {
            let Some(oldest) = cache.order.pop_front() else {
                break;
            };
            if let Some(evicted) = cache.entries.remove(&oldest).flatten() {
                cache.bytes -= evicted.bytes.len();
            }
        }
        cache.bytes += size;
        cache.order.push_back(path.to_string());
        cache.entries.insert(path.to_string(), found);
    }

    fn respond(&self, method: Method, path: &str, cached: &Cached) -> Response {
        let essence = cached
            .content_type
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let mut headers: Vec<(String, String)> = vec![
            ("content-type".to_string(), cached.content_type.clone()),
            ("content-length".to_string(), cached.bytes.len().to_string()),
            ("x-content-type-options".to_string(), "nosniff".to_string()),
        ];
        if essence == "image/svg+xml" || cached.served_path.to_ascii_lowercase().ends_with(".svg") {
            headers.push((
                "content-security-policy".to_string(),
                "default-src 'none'; sandbox".to_string(),
            ));
        }
        let mut managed_cache = Some(cache_control(
            &cached.served_path,
            &essence,
            self.config.default_max_age_seconds,
        ));
        let mut user: Vec<(String, String)> = Vec::new();
        for rule in &self.config.header_rules {
            let Some(captures) = match_rule(&rule.pattern, path) else {
                continue;
            };
            if rule.detach {
                managed_cache = None;
            }
            for (name, value) in &rule.headers {
                if name == "cache-control" {
                    managed_cache = None; // managed withdrawal
                }
                let value = substitute(value, &captures);
                user.retain(|(existing, _)| existing != name);
                user.push((name.clone(), value));
            }
        }
        if let Some(value) = managed_cache {
            headers.push(("cache-control".to_string(), value));
        }
        for (name, value) in user {
            if name == "content-length" || name == "x-content-type-options" {
                continue; // framing and nosniff are not user-settable
            }
            headers.retain(|(existing, _)| existing != &name);
            headers.push((name, value));
        }
        Response {
            status: 200,
            headers,
            body: if method == Method::Head {
                Vec::new()
            } else {
                cached.bytes.clone()
            },
        }
    }
}

fn cache_control(served_path: &str, essence: &str, default_max_age: u64) -> String {
    if is_fingerprinted(served_path) {
        "public, max-age=31536000, immutable".to_string()
    } else if essence == "text/html" {
        "no-cache".to_string()
    } else {
        format!("public, max-age={default_max_age}")
    }
}

fn is_fingerprinted(path: &str) -> bool {
    if path.starts_with("/_kamski/") {
        return true;
    }
    let file = path.rsplit('/').next().unwrap_or(path);
    let parts: Vec<&str> = file.split('.').collect();
    parts.len() >= 3
        && parts[1..parts.len() - 1].iter().any(|part| {
            part.len() >= 8
                && part
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
                && part.chars().any(|c| c.is_ascii_digit())
        })
}

fn validate_rule(rule: &HeaderRule) -> Result<(), DeclarationError> {
    let pattern = &rule.pattern;
    let bad = |why: &str| {
        declaration_error(format!(
            "static header rule pattern {pattern:?} {why}; use an absolute \
             path of literal segments, :name placeholders, and one \
             trailing * splat"
        ))
    };
    if !pattern.starts_with('/') {
        return Err(bad("is not absolute"));
    }
    let segments: Vec<&str> = pattern.split('/').skip(1).collect();
    let mut placeholders: Vec<String> = Vec::new();
    for (index, segment) in segments.iter().enumerate() {
        if segment.is_empty() {
            return Err(bad("has an empty segment"));
        }
        if *segment == "*" {
            if index != segments.len() - 1 {
                return Err(bad("places the * splat before the end"));
            }
            placeholders.push("splat".to_string());
        } else if let Some(name) = segment.strip_prefix(':') {
            if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                return Err(bad("has a malformed placeholder"));
            }
            placeholders.push(name.to_string());
        } else if segment.contains('*') || segment.contains(':') {
            return Err(bad("mixes a placeholder into a literal segment"));
        }
    }
    for (name, value) in &rule.headers {
        if name.is_empty()
            || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
            || value.chars().any(char::is_control)
        {
            return Err(declaration_error(format!(
                "static header rule {pattern:?} declares header {name:?} \
                 with an unusable name or value"
            )));
        }
        let mut rest = value.as_str();
        while let Some(colon) = rest.find(':') {
            let tail = &rest[colon + 1..];
            let name_len = tail
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                .map(char::len_utf8)
                .sum::<usize>();
            if name_len > 0 {
                let referenced = &tail[..name_len];
                if !placeholders.iter().any(|known| known == referenced) {
                    return Err(declaration_error(format!(
                        "static header rule {pattern:?} references \
                         :{referenced} in a header value, but the pattern \
                         captures only {placeholders:?}"
                    )));
                }
            }
            rest = &rest[colon + 1 + name_len..];
        }
    }
    Ok(())
}

fn match_rule(pattern: &str, path: &str) -> Option<Vec<(String, String)>> {
    let pattern_segments: Vec<&str> = pattern.split('/').skip(1).collect();
    let path_segments: Vec<&str> = path.split('/').skip(1).filter(|s| !s.is_empty()).collect();
    let mut captures: Vec<(String, String)> = Vec::new();
    for (index, segment) in pattern_segments.iter().enumerate() {
        if *segment == "*" {
            captures.push(("splat".to_string(), path_segments[index..].join("/")));
            return Some(captures);
        }
        let actual = path_segments.get(index)?;
        if let Some(name) = segment.strip_prefix(':') {
            captures.push((name.to_string(), actual.to_string()));
        } else if segment != actual {
            return None;
        }
    }
    if pattern_segments.len() == path_segments.len() {
        Some(captures)
    } else {
        None
    }
}

fn substitute(value: &str, captures: &[(String, String)]) -> String {
    let mut out = value.to_string();
    for (name, captured) in captures {
        out = out.replace(&format!(":{name}"), captured);
    }
    out
}
