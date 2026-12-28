//! Manifest JSON: the embedding layer's hand-off format, plus embedded
//! size accounting (spec C-07).
//!
//! A manifest carries entries only — declarations (schema included) are
//! code and are supplied again on restore, where every entry is
//! revalidated exactly as in [`Collections::build`]. Shape:
//! `{"version":1,"entries":[{"collection","id","locale","data","body"}]}`
//! with `locale`/`body` null when absent, entries in
//! (collection, locale, id) order. Unknown keys and other versions are
//! rejected rather than silently misread.

use crate::collections::Collections;
use crate::declare::{CollectionDecl, Runtime};
use crate::entry::EntryInput;
use crate::error::{ContentError, Result};
use serde_json::{Map, Value};

/// Server collections embedding more than this earn a build note.
pub const SERVER_EMBED_WARN_BYTES: usize = 512 * 1024;
/// A server/Workers bundle past this earns a build note. Recorded here
/// as the threshold the embedding layer applies to its bundle total.
pub const BUNDLE_WARN_BYTES: usize = 1024 * 1024;

impl Collections {
    pub fn to_manifest(&self) -> Value {
        let entries: Vec<Value> = self
            .entries
            .values()
            .map(|entry| {
                let mut map = Map::new();
                map.insert(
                    "collection".into(),
                    Value::String(entry.collection().into()),
                );
                map.insert("id".into(), Value::String(entry.id().into()));
                map.insert(
                    "locale".into(),
                    entry
                        .locale()
                        .map_or(Value::Null, |l| Value::String(l.into())),
                );
                map.insert("data".into(), entry.data().clone());
                map.insert(
                    "body".into(),
                    entry
                        .body()
                        .map_or(Value::Null, |b| Value::String(b.into())),
                );
                Value::Object(map)
            })
            .collect();
        let mut root = Map::new();
        root.insert("version".into(), Value::from(1));
        root.insert("entries".into(), Value::Array(entries));
        Value::Object(root)
    }

    pub fn to_manifest_json(&self) -> String {
        self.to_manifest().to_string()
    }

    /// Restore from manifest JSON, revalidating against `decls`.
    pub fn from_manifest_json(decls: Vec<CollectionDecl>, json: &str) -> Result<Collections> {
        let value: Value = serde_json::from_str(json).map_err(|error| {
            ContentError::content(format!(
                "content manifest is not valid JSON ({error}); regenerate it with \
                 to_manifest_json() instead of editing it by hand"
            ))
        })?;
        Self::from_manifest(decls, &value)
    }

    pub fn from_manifest(decls: Vec<CollectionDecl>, manifest: &Value) -> Result<Collections> {
        let bad = |why: String| {
            ContentError::content(format!(
                "content manifest {why}; regenerate it with to_manifest_json() \
                 instead of editing it by hand"
            ))
        };
        let Some(root) = manifest.as_object() else {
            return Err(bad("is not a JSON object".into()));
        };
        for key in root.keys() {
            if key != "version" && key != "entries" {
                return Err(bad(format!("has unknown key {key:?}")));
            }
        }
        match root.get("version").and_then(Value::as_u64) {
            Some(1) => {}
            other => {
                return Err(bad(format!(
                    "has version {other:?}, this build reads version 1"
                )));
            }
        }
        let Some(entries) = root.get("entries").and_then(Value::as_array) else {
            return Err(bad("has no entries array".into()));
        };
        let mut inputs = Vec::with_capacity(entries.len());
        for (index, entry) in entries.iter().enumerate() {
            inputs.push(
                parse_manifest_entry(entry).map_err(|why| bad(format!("entry {index} {why}")))?,
            );
        }
        Collections::build(decls, inputs)
    }

    /// Total embedded bytes across all collections.
    pub fn embedded_bytes(&self) -> usize {
        self.entries.values().map(|e| e.embedded_bytes()).sum()
    }

    /// Embedded bytes of one collection; unknown names are an error.
    pub fn embedded_bytes_for(&self, name: &str) -> Result<usize> {
        if !self.decls.contains_key(name) {
            return Err(ContentError::content(format!(
                "unknown collection {name:?}; fix the name or declare the collection"
            )));
        }
        Ok(self
            .entries
            .values()
            .filter(|e| e.collection() == name)
            .map(|e| e.embedded_bytes())
            .sum())
    }

    /// Embedded bytes that land in the server bundle (`runtime server`).
    pub fn server_embedded_bytes(&self) -> usize {
        self.entries
            .values()
            .filter(|e| self.decls[e.collection()].runtime == Runtime::Server)
            .map(|e| e.embedded_bytes())
            .sum()
    }

    /// Build notes for oversized server embedding (spec C-07), naming
    /// the largest server collection. Empty when within budget.
    pub fn size_warnings(&self) -> Vec<String> {
        let total = self.server_embedded_bytes();
        if total <= SERVER_EMBED_WARN_BYTES {
            return Vec::new();
        }
        let largest = self
            .decls
            .values()
            .filter(|decl| decl.runtime == Runtime::Server)
            .map(|decl| {
                (
                    decl.name.as_str(),
                    self.embedded_bytes_for(&decl.name).unwrap_or(0),
                )
            })
            .max_by_key(|(_, bytes)| *bytes);
        let largest = largest.map_or_else(String::new, |(name, bytes)| {
            format!("; largest is {name:?} at {bytes} bytes")
        });
        vec![format!(
            "server collections embed {total} bytes of content, over the \
             {SERVER_EMBED_WARN_BYTES}-byte note threshold{largest}. Collections \
             read only at build time belong in runtime build at any scale; a \
             server collection that outgrows this belongs in a store or database \
             behind an endpoint"
        )]
    }
}

fn parse_manifest_entry(entry: &Value) -> std::result::Result<EntryInput, String> {
    let Some(map) = entry.as_object() else {
        return Err("is not a JSON object".into());
    };
    for key in map.keys() {
        if !matches!(
            key.as_str(),
            "collection" | "id" | "locale" | "data" | "body"
        ) {
            return Err(format!("has unknown key {key:?}"));
        }
    }
    let text = |key: &str| -> std::result::Result<String, String> {
        map.get(key)
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| format!("has no string {key:?}"))
    };
    let optional_text = |key: &str| -> std::result::Result<Option<String>, String> {
        match map.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(value)) => Ok(Some(value.clone())),
            Some(_) => Err(format!("has a non-string {key:?}")),
        }
    };
    let Some(data) = map.get("data") else {
        return Err("has no \"data\"".into());
    };
    Ok(EntryInput {
        collection: text("collection")?,
        id: text("id")?,
        locale: optional_text("locale")?,
        data: data.clone(),
        body: optional_text("body")?,
    })
}
