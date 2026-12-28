use crate::declare::{CollectionDecl, Runtime};
use crate::entry::{Entry, EntryInput, validate_entry};
use crate::error::{ContentError, Result};
use serde_json::Value;
use std::collections::BTreeMap;

/// Entry identity: (collection, locale, id). Locale-less entries sort
/// before localized ones, which is also their selection priority.
pub(crate) type Key = (String, Option<String>, String);

/// The in-memory collections value: declarations plus every validated
/// entry. File scanning and embedding generation live outside; this is
/// what they produce and what pages/endpoints read.
#[derive(Debug)]
pub struct Collections {
    pub(crate) decls: BTreeMap<String, CollectionDecl>,
    pub(crate) entries: BTreeMap<Key, Entry>,
}

impl Collections {
    /// Validate declarations and entries into a collections value.
    ///
    /// Checks, in order: declaration shape (trust, search/draft/reference
    /// fields, dir, locales), duplicate collection names, reference
    /// targets exist, then per entry: known collection, slug id, locale
    /// rules, kind match (body present exactly for content), duplicate
    /// (collection, locale, id), schema validation of frontmatter/data.
    /// Finally every declared reference must point at an existing entry.
    pub fn build(decls: Vec<CollectionDecl>, inputs: Vec<EntryInput>) -> Result<Collections> {
        let mut decl_map: BTreeMap<String, CollectionDecl> = BTreeMap::new();
        for decl in decls {
            decl.validate()?;
            if decl_map.contains_key(&decl.name) {
                return Err(ContentError::declaration(format!(
                    "collection {:?} is declared twice; keep one declaration per \
                     collection name",
                    decl.name
                )));
            }
            decl_map.insert(decl.name.clone(), decl);
        }
        for decl in decl_map.values() {
            for reference in &decl.references {
                if !decl_map.contains_key(&reference.collection) {
                    return Err(ContentError::declaration(format!(
                        "collection {:?}: reference field {:?} targets collection {:?}, \
                         which is not declared; declare it or fix the target name",
                        decl.name, reference.field, reference.collection
                    )));
                }
            }
        }

        let mut entries: BTreeMap<Key, Entry> = BTreeMap::new();
        for input in inputs {
            let entry = validate_entry(&decl_map, input)?;
            let key = (
                entry.collection().to_string(),
                entry.locale().map(str::to_string),
                entry.id().to_string(),
            );
            if entries.contains_key(&key) {
                return Err(ContentError::content(format!(
                    "duplicate entry {:?} (locale {}) in collection {:?}; entry ids \
                     must be unique per locale, rename one of them",
                    key.2,
                    key.1.as_deref().unwrap_or("-"),
                    key.0
                )));
            }
            entries.insert(key, entry);
        }

        let collections = Collections {
            decls: decl_map,
            entries,
        };
        collections.check_references()?;
        Ok(collections)
    }

    pub fn declaration(&self, name: &str) -> Option<&CollectionDecl> {
        self.decls.get(name)
    }

    pub fn collection_names(&self) -> impl Iterator<Item = &str> {
        self.decls.keys().map(String::as_str)
    }

    fn decl_or_err(&self, name: &str) -> Result<&CollectionDecl> {
        self.decls.get(name).ok_or_else(|| {
            let declared: Vec<&str> = self.collection_names().collect();
            let hint = if declared.is_empty() {
                "no collections are declared".to_string()
            } else {
                format!("declared collections: {}", declared.join(", "))
            };
            ContentError::content(format!(
                "unknown collection {name:?}; {hint}. Fix the name or declare the \
                 collection"
            ))
        })
    }

    fn check_access(&self, name: &str, at_request: bool) -> Result<&CollectionDecl> {
        let decl = self.decl_or_err(name)?;
        if at_request && decl.runtime == Runtime::Build {
            return Err(ContentError::content(format!(
                "collection {name:?} is declared runtime build and cannot be read at \
                 request time; read it while building, or change its declaration to \
                 runtime server if requests need it"
            )));
        }
        Ok(decl)
    }

    /// All entries of a collection, ordered by id, then locale
    /// (locale-less first). Build-time read: any runtime is allowed.
    pub fn collection(&self, name: &str) -> Result<Vec<&Entry>> {
        self.collection_inner(name, false)
    }

    /// Like [`Collections::collection`], but a `runtime build` collection
    /// is an error naming its declaration (spec C-01).
    pub fn collection_at_request(&self, name: &str) -> Result<Vec<&Entry>> {
        self.collection_inner(name, true)
    }

    fn collection_inner(&self, name: &str, at_request: bool) -> Result<Vec<&Entry>> {
        self.check_access(name, at_request)?;
        let mut entries: Vec<&Entry> = self
            .entries
            .values()
            .filter(|entry| entry.collection() == name)
            .collect();
        entries.sort_by(|a, b| entry_order(a, b));
        Ok(entries)
    }

    /// One entry per id, choosing the version for `locale`: a locale-less
    /// entry wins, then the requested locale, then the default locale.
    /// With `locale: None` the default-locale version (else the first
    /// locale) is chosen. Ordered by id. This is the pool search uses
    /// for a locale, too.
    pub fn collection_for(&self, name: &str, locale: Option<&str>) -> Result<Vec<&Entry>> {
        self.collection_for_inner(name, locale, false)
    }

    pub fn collection_for_at_request(
        &self,
        name: &str,
        locale: Option<&str>,
    ) -> Result<Vec<&Entry>> {
        self.collection_for_inner(name, locale, true)
    }

    pub(crate) fn collection_for_inner(
        &self,
        name: &str,
        locale: Option<&str>,
        at_request: bool,
    ) -> Result<Vec<&Entry>> {
        let decl = self.check_access(name, at_request)?;
        let mut by_id: BTreeMap<&str, Vec<&Entry>> = BTreeMap::new();
        for entry in self.entries.values().filter(|e| e.collection() == name) {
            by_id.entry(entry.id()).or_default().push(entry);
        }
        let mut chosen = Vec::with_capacity(by_id.len());
        for versions in by_id.values() {
            if let Some(entry) = choose_version(versions, locale, decl.default_locale.as_deref()) {
                chosen.push(entry);
            }
        }
        Ok(chosen)
    }

    /// Look up one entry. Unknown collection is an error; a missing entry
    /// is `None`. Locale selection follows [`Collections::collection_for`].
    pub fn entry(&self, name: &str, id: &str, locale: Option<&str>) -> Result<Option<&Entry>> {
        self.entry_inner(name, id, locale, false)
    }

    pub fn entry_at_request(
        &self,
        name: &str,
        id: &str,
        locale: Option<&str>,
    ) -> Result<Option<&Entry>> {
        self.entry_inner(name, id, locale, true)
    }

    fn entry_inner(
        &self,
        name: &str,
        id: &str,
        locale: Option<&str>,
        at_request: bool,
    ) -> Result<Option<&Entry>> {
        let decl = self.check_access(name, at_request)?;
        let versions: Vec<&Entry> = self
            .entries
            .values()
            .filter(|e| e.collection() == name && e.id() == id)
            .collect();
        Ok(choose_version(
            &versions,
            locale,
            decl.default_locale.as_deref(),
        ))
    }

    /// Resolve a single-id reference field of `entry` to its target entry.
    /// `None` when the field is absent/optional. Existence was checked at
    /// build time, so a present id always resolves.
    pub fn resolve_reference(&self, entry: &Entry, field: &str) -> Result<Option<&Entry>> {
        let ids = self.reference_ids(entry, field, false)?;
        Ok(ids
            .first()
            .and_then(|id| self.reference_target(entry, field, id)))
    }

    /// Resolve a list reference field of `entry` to its target entries,
    /// in the order the ids are listed.
    pub fn resolve_references(&self, entry: &Entry, field: &str) -> Result<Vec<&Entry>> {
        let ids = self.reference_ids(entry, field, true)?;
        Ok(ids
            .iter()
            .filter_map(|id| self.reference_target(entry, field, id))
            .collect())
    }

    fn reference_ids(&self, entry: &Entry, field: &str, many: bool) -> Result<Vec<String>> {
        let decl = self.decl_or_err(entry.collection())?;
        let Some(reference) = decl.references.iter().find(|r| r.field == field) else {
            return Err(ContentError::content(format!(
                "field {field:?} of collection {:?} is not a declared reference; \
                 declare it with .reference(..)/.reference_many(..) or read the raw \
                 value from entry.data()",
                entry.collection()
            )));
        };
        if reference.many != many {
            let (declared, wanted) = if reference.many {
                ("a list of ids (.reference_many)", "resolve_references")
            } else {
                ("a single id (.reference)", "resolve_reference")
            };
            return Err(ContentError::content(format!(
                "field {field:?} of collection {:?} is declared as {declared}; \
                 call {wanted}(..) instead",
                entry.collection()
            )));
        }
        Ok(reference_values(entry, reference))
    }

    fn reference_target(&self, from: &Entry, field: &str, id: &str) -> Option<&Entry> {
        let decl = self.decls.get(from.collection())?;
        let reference = decl.references.iter().find(|r| r.field == field)?;
        let target_decl = self.decls.get(&reference.collection)?;
        let versions: Vec<&Entry> = self
            .entries
            .values()
            .filter(|e| e.collection() == reference.collection && e.id() == id)
            .collect();
        choose_version(
            &versions,
            from.locale(),
            target_decl.default_locale.as_deref(),
        )
    }

    /// Every declared reference of every entry must name an existing
    /// entry (in the referencing entry's locale pool, with locale-less
    /// and default-locale fallback).
    fn check_references(&self) -> Result<()> {
        for entry in self.entries.values() {
            let decl = &self.decls[entry.collection()];
            for reference in &decl.references {
                for id in reference_values(entry, reference) {
                    if id.is_empty() {
                        return Err(ContentError::content(format!(
                            "not_a_reference: entry {:?} in collection {:?} has an \
                             empty reference in field {:?}; write the id of an entry \
                             in collection {:?} or remove the field",
                            entry.id(),
                            entry.collection(),
                            reference.field,
                            reference.collection
                        )));
                    }
                    if self
                        .reference_target(entry, &reference.field, &id)
                        .is_none()
                    {
                        return Err(ContentError::content(format!(
                            "not_a_reference: entry {:?} in collection {:?} references \
                             {:?} in field {:?}, but collection {:?} has no such entry; \
                             fix the id or add the entry",
                            entry.id(),
                            entry.collection(),
                            id,
                            reference.field,
                            reference.collection
                        )));
                    }
                }
            }
        }
        Ok(())
    }
}

/// Ids listed in a reference field; absent/null/non-string shapes were
/// already excluded by schema validation, so they read as no ids here.
fn reference_values(entry: &Entry, reference: &crate::declare::ReferenceDecl) -> Vec<String> {
    let Some(value) = entry.data().get(&reference.field) else {
        return Vec::new();
    };
    if reference.many {
        match value {
            Value::Array(items) => items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .collect(),
            _ => Vec::new(),
        }
    } else {
        match value.as_str() {
            Some(id) => vec![id.to_string()],
            None => Vec::new(),
        }
    }
}

/// Version choice for one id: locale-less first, then the requested
/// locale, then the default locale, then (no locale requested) the
/// first locale in sorted order. A requested locale with neither a
/// matching, locale-less, nor default version yields `None` — fallback
/// is to the default locale only (spec C-04).
fn choose_version<'a>(
    versions: &[&'a Entry],
    locale: Option<&str>,
    default_locale: Option<&str>,
) -> Option<&'a Entry> {
    let find = |wanted: Option<&str>| {
        versions
            .iter()
            .find(|entry| entry.locale() == wanted)
            .copied()
    };
    if let Some(entry) = find(None) {
        return Some(entry);
    }
    if let Some(locale) = locale
        && let Some(entry) = find(Some(locale))
    {
        return Some(entry);
    }
    if let Some(default) = default_locale
        && let Some(entry) = find(Some(default))
    {
        return Some(entry);
    }
    if locale.is_none() {
        return versions
            .iter()
            .min_by(|a, b| a.locale().cmp(&b.locale()))
            .copied();
    }
    None
}

pub(crate) fn entry_order(a: &Entry, b: &Entry) -> std::cmp::Ordering {
    a.id().cmp(b.id()).then_with(|| a.locale().cmp(&b.locale()))
}
