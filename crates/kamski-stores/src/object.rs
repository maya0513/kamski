//! Object store contract (S-08): byte objects under hierarchical
//! keys, listed in key order with cursor pagination. A file
//! implementation declares host scope; memory declares process.

use crate::clock::{Clock, SystemClock};
use crate::contract::{Entries, Scope, check_max_entries, lock};
use crate::error::{StoreError, StoreResult};
use kamski_core::DeclarationError;
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ObjectMeta {
    pub key: String,
    pub size_bytes: u64,
    pub content_type: Option<String>,
    pub updated_at_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredObject {
    pub meta: ObjectMeta,
    pub bytes: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ObjectListPage {
    pub objects: Vec<ObjectMeta>,
    /// Pass back as `cursor` for the next page; `None` at the end.
    pub next_cursor: Option<String>,
}

/// Keys are `/`-separated paths: non-empty, no leading or trailing
/// slash, no empty, `.` or `..` segments, no control characters, at
/// most 1024 bytes. The rule keeps a key from escaping a file-backed
/// store's root and keeps listing order meaningful.
pub fn check_object_key(store: &str, key: &str) -> StoreResult<()> {
    let bad = |why: &str| {
        StoreError::invalid_argument(format!(
            "{store}: object key {key:?} {why}; keys are slash-separated \
             paths like \"uploads/2026/report.pdf\" with no leading slash, \
             empty, \".\" or \"..\" segments"
        ))
    };
    if key.is_empty() {
        return Err(bad("is empty"));
    }
    if key.len() > 1024 {
        return Err(bad("is longer than 1024 bytes"));
    }
    if key.chars().any(|c| c.is_control()) {
        return Err(bad("contains control characters"));
    }
    for segment in key.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(bad("has an empty, \".\" or \"..\" segment"));
        }
    }
    Ok(())
}

pub(crate) fn check_content_type(store: &str, content_type: Option<&str>) -> StoreResult<()> {
    if let Some(content_type) = content_type
        && (content_type.is_empty() || content_type.chars().any(|c| c.is_control()))
    {
        return Err(StoreError::invalid_argument(format!(
            "{store}: content_type {content_type:?} is empty or contains \
             control characters; pass a media type like \"image/png\" or None"
        )));
    }
    Ok(())
}

/// The object store contract. Each call is one atomic step; `put`
/// replaces any existing object under the key.
pub trait ObjectStore: Send + Sync {
    fn put(&self, key: &str, bytes: Vec<u8>, content_type: Option<&str>)
    -> StoreResult<ObjectMeta>;
    fn get(&self, key: &str) -> StoreResult<Option<StoredObject>>;
    fn head(&self, key: &str) -> StoreResult<Option<ObjectMeta>>;
    /// Objects under `prefix` (empty for all) in key order,
    /// starting after `cursor`, at most `limit`.
    fn list(&self, prefix: &str, cursor: Option<&str>, limit: usize)
    -> StoreResult<ObjectListPage>;
    /// Returns whether an object was removed.
    fn delete(&self, key: &str) -> StoreResult<bool>;
    fn scope(&self) -> Scope;
}

/// In-memory implementation (process scope). Over the entry cap the
/// oldest object is evicted (S-02); a declared `max_object_bytes`
/// rejects larger puts instead of truncating them.
pub struct MemoryObjectStore {
    max_entries: Option<usize>,
    max_object_bytes: Option<u64>,
    clock: Arc<dyn Clock>,
    objects: Mutex<Entries<StoredObject>>,
}

impl MemoryObjectStore {
    pub fn new() -> MemoryObjectStore {
        MemoryObjectStore::with_options(None, None, Arc::new(SystemClock))
            .expect("no limit is always valid")
    }

    pub fn with_options(
        max_entries: Option<usize>,
        max_object_bytes: Option<u64>,
        clock: Arc<dyn Clock>,
    ) -> Result<MemoryObjectStore, DeclarationError> {
        check_max_entries("memory object store", max_entries)?;
        if max_object_bytes == Some(0) {
            return Err(DeclarationError(
                "memory object store: max_object_bytes must be a positive \
                 integer, got 0; declare at least 1 or pass None for no limit"
                    .to_string(),
            ));
        }
        Ok(MemoryObjectStore {
            max_entries,
            max_object_bytes,
            clock,
            objects: Mutex::new(Entries::new()),
        })
    }
}

impl Default for MemoryObjectStore {
    fn default() -> Self {
        Self::new()
    }
}

impl ObjectStore for MemoryObjectStore {
    fn put(
        &self,
        key: &str,
        bytes: Vec<u8>,
        content_type: Option<&str>,
    ) -> StoreResult<ObjectMeta> {
        check_object_key("object store", key)?;
        check_content_type("object store", content_type)?;
        if let Some(max) = self.max_object_bytes
            && bytes.len() as u64 > max
        {
            return Err(StoreError::invalid_argument(format!(
                "object store: object {key:?} is {} bytes, over the declared \
                 max_object_bytes {max}; store a smaller object or raise the \
                 declaration",
                bytes.len()
            )));
        }
        let meta = ObjectMeta {
            key: key.to_string(),
            size_bytes: bytes.len() as u64,
            content_type: content_type.map(str::to_string),
            updated_at_ms: self.clock.now_ms(),
        };
        let mut objects = lock(&self.objects);
        objects.upsert(
            key,
            StoredObject {
                meta: meta.clone(),
                bytes,
            },
        );
        objects.evict_to_cap(self.max_entries, 0, |_| None);
        Ok(meta)
    }

    fn get(&self, key: &str) -> StoreResult<Option<StoredObject>> {
        check_object_key("object store", key)?;
        Ok(lock(&self.objects).get(key).cloned())
    }

    fn head(&self, key: &str) -> StoreResult<Option<ObjectMeta>> {
        check_object_key("object store", key)?;
        Ok(lock(&self.objects).get(key).map(|o| o.meta.clone()))
    }

    fn list(
        &self,
        prefix: &str,
        cursor: Option<&str>,
        limit: usize,
    ) -> StoreResult<ObjectListPage> {
        if limit == 0 {
            return Err(StoreError::invalid_argument(
                "object store: list limit must be a positive integer, got 0; \
                 request at least 1 object per page",
            ));
        }
        let objects = lock(&self.objects);
        let mut keys: Vec<&StoredObject> = objects
            .list
            .iter()
            .map(|(_, o)| o)
            .filter(|o| o.meta.key.starts_with(prefix))
            .filter(|o| cursor.is_none_or(|c| o.meta.key.as_str() > c))
            .collect();
        keys.sort_by(|a, b| a.meta.key.cmp(&b.meta.key));
        let page: Vec<ObjectMeta> = keys.iter().take(limit).map(|o| o.meta.clone()).collect();
        let next_cursor = if keys.len() > limit {
            page.last().map(|m| m.key.clone())
        } else {
            None
        };
        Ok(ObjectListPage {
            objects: page,
            next_cursor,
        })
    }

    fn delete(&self, key: &str) -> StoreResult<bool> {
        check_object_key("object store", key)?;
        Ok(lock(&self.objects).remove(key).is_some())
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }
}
