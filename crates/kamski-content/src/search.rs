//! Deterministic substring search over declared fields (spec C-06).
//!
//! Ranking skeleton, in order: more matched terms first, then phrase
//! matches, then score, then id, then locale (locale-less first). Score
//! weights earlier declared fields more heavily and counts occurrences.
//! The exact coefficients are this crate's own: the TS coefficients could
//! not be extracted, so scores are **not** claimed compatible (Q-17) —
//! only the ranking skeleton is.

use crate::collections::Collections;
use crate::entry::Entry;
use crate::error::{ContentError, Result};
use serde_json::Value;

#[derive(Clone, Copy, Debug)]
pub struct SearchHit<'a> {
    pub entry: &'a Entry,
    pub score: u64,
    /// Distinct query terms found in this entry.
    pub matched_terms: usize,
    /// The whole query phrase occurs in some declared field.
    pub phrase: bool,
}

impl Collections {
    /// Search a collection's declared fields. Empty/whitespace query is
    /// an empty result; a collection without declared search fields is
    /// an error naming the declaration. With `locale`, the pool is the
    /// locale-selected version of each id (locale-less and default
    /// fallback included, as in `collection_for`); without it, every
    /// locale version is searched. Drafts stay in the results with
    /// `entry.is_draft()` set.
    pub fn search(
        &self,
        name: &str,
        query: &str,
        locale: Option<&str>,
    ) -> Result<Vec<SearchHit<'_>>> {
        self.search_inner(name, query, locale, false)
    }

    pub fn search_at_request(
        &self,
        name: &str,
        query: &str,
        locale: Option<&str>,
    ) -> Result<Vec<SearchHit<'_>>> {
        self.search_inner(name, query, locale, true)
    }

    fn search_inner(
        &self,
        name: &str,
        query: &str,
        locale: Option<&str>,
        at_request: bool,
    ) -> Result<Vec<SearchHit<'_>>> {
        let pool = if locale.is_some() {
            self.collection_for_inner(name, locale, at_request)?
        } else if at_request {
            self.collection_at_request(name)?
        } else {
            self.collection(name)?
        };
        let decl = self.declaration(name).expect("pool lookup checked it");
        let Some(fields) = &decl.search_fields else {
            return Err(ContentError::declaration(format!(
                "collection {name:?} does not declare search fields; add \
                 .search_fields(vec![\"title\", \"body\"]) to its declaration or \
                 do not search it"
            )));
        };

        let mut terms: Vec<String> = Vec::new();
        for term in query.split_whitespace() {
            let term = term.to_lowercase();
            if !terms.contains(&term) {
                terms.push(term);
            }
        }
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let phrase = terms.join(" ");

        let mut hits: Vec<SearchHit<'_>> = Vec::new();
        for entry in pool {
            let mut score: u64 = 0;
            let mut matched = vec![false; terms.len()];
            let mut phrase_found = false;
            for (index, field) in fields.iter().enumerate() {
                let Some(text) = field_text(entry, field) else {
                    continue;
                };
                let text = text.to_lowercase();
                // Earlier fields weigh more: first of n fields weighs n.
                let weight = (fields.len() - index) as u64;
                for (term_index, term) in terms.iter().enumerate() {
                    let occurrences = count_occurrences(&text, term);
                    if occurrences > 0 {
                        matched[term_index] = true;
                        score += weight * occurrences as u64;
                    }
                }
                if terms.len() > 1 {
                    let occurrences = count_occurrences(&text, &phrase);
                    if occurrences > 0 {
                        phrase_found = true;
                        score += weight * occurrences as u64 * terms.len() as u64;
                    }
                }
            }
            let matched_terms = matched.iter().filter(|found| **found).count();
            if matched_terms > 0 {
                hits.push(SearchHit {
                    entry,
                    score,
                    matched_terms,
                    phrase: phrase_found,
                });
            }
        }
        hits.sort_by(|a, b| {
            b.matched_terms
                .cmp(&a.matched_terms)
                .then_with(|| b.phrase.cmp(&a.phrase))
                .then_with(|| b.score.cmp(&a.score))
                .then_with(|| a.entry.id().cmp(b.entry.id()))
                .then_with(|| a.entry.locale().cmp(&b.entry.locale()))
        });
        Ok(hits)
    }
}

/// Text a search field contributes: the body for `"body"`, a string field
/// as-is, a string list joined with spaces (so phrases can span tags).
/// Non-string values and list elements are skipped (spec C-06).
fn field_text(entry: &Entry, field: &str) -> Option<String> {
    if field == "body" {
        return entry.body().map(str::to_string);
    }
    match entry.data().get(field) {
        Some(Value::String(text)) => Some(text.clone()),
        Some(Value::Array(items)) => {
            let parts: Vec<&str> = items.iter().filter_map(Value::as_str).collect();
            if parts.is_empty() {
                None
            } else {
                Some(parts.join(" "))
            }
        }
        _ => None,
    }
}

/// Non-overlapping substring occurrences. Works for languages without
/// spaces: terms are whatever whitespace splitting produced, and a
/// Japanese query with no spaces is one term matched as a substring.
fn count_occurrences(text: &str, term: &str) -> usize {
    if term.is_empty() {
        return 0;
    }
    text.match_indices(term).count()
}
