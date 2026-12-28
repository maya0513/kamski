use crate::declare::{CollectionDecl, CollectionKind, valid_entry_id, valid_locale};
use crate::error::{ContentError, Result};
use crate::markdown::{MarkdownRenderer, Rendered};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::OnceLock;

/// One entry as handed to [`crate::Collections::build`] by the embedding
/// layer: already read from wherever it lives (file scan, manifest,
/// database), not yet validated.
#[derive(Clone, Debug)]
pub struct EntryInput {
    pub collection: String,
    pub id: String,
    pub locale: Option<String>,
    /// Frontmatter for a content collection, the whole value for data.
    pub data: Value,
    /// Markdown body. Required for content collections, forbidden for data.
    pub body: Option<String>,
}

impl EntryInput {
    pub fn content(
        collection: impl Into<String>,
        id: impl Into<String>,
        frontmatter: Value,
        body: impl Into<String>,
    ) -> EntryInput {
        EntryInput {
            collection: collection.into(),
            id: id.into(),
            locale: None,
            data: frontmatter,
            body: Some(body.into()),
        }
    }

    pub fn data(collection: impl Into<String>, id: impl Into<String>, data: Value) -> EntryInput {
        EntryInput {
            collection: collection.into(),
            id: id.into(),
            locale: None,
            data,
            body: None,
        }
    }

    pub fn locale(mut self, locale: impl Into<String>) -> EntryInput {
        self.locale = Some(locale.into());
        self
    }
}

/// A validated entry. Immutable once built; the rendered HTML is the one
/// piece of interior state, computed on first access and cached (the
/// body is stored once and search runs over it, spec C-05).
#[derive(Debug)]
pub struct Entry {
    collection: String,
    id: String,
    locale: Option<String>,
    data: Value,
    body: Option<String>,
    draft: bool,
    rendered: OnceLock<Rendered>,
}

impl Entry {
    pub(crate) fn new(
        collection: String,
        id: String,
        locale: Option<String>,
        data: Value,
        body: Option<String>,
        draft: bool,
    ) -> Entry {
        Entry {
            collection,
            id,
            locale,
            data,
            body,
            draft,
            rendered: OnceLock::new(),
        }
    }

    pub fn collection(&self) -> &str {
        &self.collection
    }

    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn locale(&self) -> Option<&str> {
        self.locale.as_deref()
    }

    /// Validated frontmatter (content) or data value (data collection).
    pub fn data(&self) -> &Value {
        &self.data
    }

    /// Markdown body; `None` for data-collection entries.
    pub fn body(&self) -> Option<&str> {
        self.body.as_deref()
    }

    pub fn is_draft(&self) -> bool {
        self.draft
    }

    /// Render the body with `renderer`, caching the first render. Later
    /// calls return the cached render even if a different renderer is
    /// passed — one entry, one rendering. Data entries have no body and
    /// render to an empty `Rendered`.
    pub fn rendered_with(&self, renderer: &dyn MarkdownRenderer) -> &Rendered {
        self.rendered
            .get_or_init(|| renderer.render(self.body.as_deref().unwrap_or("")))
    }

    /// Render without touching the cache (e.g. a one-off policy).
    pub fn render(&self, renderer: &dyn MarkdownRenderer) -> Rendered {
        renderer.render(self.body.as_deref().unwrap_or(""))
    }

    /// Rendered HTML via the default pulldown-cmark renderer, cached.
    /// Without the `pulldown` feature this names the missing renderer
    /// instead of guessing (spec C-05).
    pub fn html(&self) -> Result<&Rendered> {
        #[cfg(feature = "pulldown")]
        {
            Ok(self.rendered_with(&crate::markdown::PulldownRenderer::default()))
        }
        #[cfg(not(feature = "pulldown"))]
        {
            Err(ContentError::content(format!(
                "entry {:?} in collection {:?} cannot render html: this build has no \
                 markdown renderer (the `pulldown` feature is off); enable the \
                 feature or pass a renderer to rendered_with(..)",
                self.id, self.collection
            )))
        }
    }

    /// Bytes this entry contributes to the embedded bundle: id, locale,
    /// serialized data and body. An accounting estimate for the size
    /// warnings, not a promise about any particular bundle format.
    pub(crate) fn embedded_bytes(&self) -> usize {
        self.id.len()
            + self.locale.as_deref().map_or(0, str::len)
            + self.data.to_string().len()
            + self.body.as_deref().map_or(0, str::len)
    }
}

pub(crate) fn validate_entry(
    decls: &BTreeMap<String, CollectionDecl>,
    input: EntryInput,
) -> Result<Entry> {
    let Some(decl) = decls.get(&input.collection) else {
        let declared: Vec<&str> = decls.keys().map(String::as_str).collect();
        return Err(ContentError::content(format!(
            "entry {:?} belongs to collection {:?}, which is not declared; \
             declared collections: {}. Fix the collection name or declare it",
            input.id,
            input.collection,
            if declared.is_empty() {
                "(none)".to_string()
            } else {
                declared.join(", ")
            }
        )));
    };
    if !valid_entry_id(&input.id) {
        return Err(ContentError::content(format!(
            "entry id {:?} in collection {:?} is not a usable slug; use '/'-separated \
             segments of letters, digits and '-._~' with no empty or dot segments",
            input.id, input.collection
        )));
    }
    match (&input.locale, decl.localized) {
        (Some(locale), false) => {
            return Err(ContentError::content(format!(
                "entry {:?} in collection {:?} carries locale {locale:?} but the \
                 collection is not localized; declare .localized(..) or drop the locale",
                input.id, input.collection
            )));
        }
        (Some(locale), true) if !valid_locale(locale) => {
            return Err(ContentError::content(format!(
                "entry {:?} in collection {:?} has malformed locale {locale:?}; \
                 use a locale tag such as \"en\" or \"ja-JP\"",
                input.id, input.collection
            )));
        }
        _ => {}
    }
    match (decl.kind, &input.body) {
        (CollectionKind::Content, None) => {
            return Err(ContentError::content(format!(
                "entry {:?} in content collection {:?} has no markdown body; \
                 build it with EntryInput::content(..)",
                input.id, input.collection
            )));
        }
        (CollectionKind::Data, Some(_)) => {
            return Err(ContentError::content(format!(
                "entry {:?} in data collection {:?} carries a markdown body; \
                 data entries are values only, build it with EntryInput::data(..)",
                input.id, input.collection
            )));
        }
        _ => {}
    }
    let data = decl
        .schema
        .validate(&input.data)
        .map_err(|issues| ContentError::Validation {
            collection: input.collection.clone(),
            id: input.id.clone(),
            locale: input.locale.clone(),
            issues,
        })?;
    let draft = decl
        .draft_field
        .as_deref()
        .and_then(|field| data.get(field))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    Ok(Entry::new(
        input.collection,
        input.id,
        input.locale,
        data,
        input.body,
        draft,
    ))
}
