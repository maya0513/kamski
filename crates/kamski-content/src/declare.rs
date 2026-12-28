use crate::error::{ContentError, Result};
use kamski_validation::Schema;

/// What a collection holds: markdown entries (`Content`, frontmatter +
/// body) or plain data values (`Data`, validated whole).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CollectionKind {
    Content,
    Data,
}

/// Where a collection is embedded. Declared, never inferred (spec C-01):
/// `Build` entries stay out of the server bundle and reading them at
/// request time is an error; `Server` entries are request-time readable.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Runtime {
    Build,
    Server,
}

/// Who wrote the markdown. Only `Author` exists today: files the app
/// author controls in the repository. Rendering user-generated markdown
/// is out of scope, so there is deliberately no untrusted variant yet;
/// adding one later must come with a sanitizer decision.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trust {
    Author,
}

/// A typed reference declared on the content side (spec C-03): the named
/// field holds an entry id (or, with `many`, a list of ids) of the target
/// collection. Existence of every referenced entry is checked when the
/// collections are built, not when a page happens to resolve it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReferenceDecl {
    pub field: String,
    pub collection: String,
    pub many: bool,
}

/// One collection declaration. Build with [`CollectionDecl::new`] and the
/// builder methods; the declaration is checked as a whole by
/// [`crate::Collections::build`], which is where cross-collection rules
/// (reference targets) can be verified.
#[derive(Clone, Debug)]
pub struct CollectionDecl {
    pub name: String,
    pub kind: CollectionKind,
    pub runtime: Runtime,
    pub schema: Schema,
    pub trust: Option<Trust>,
    /// Source directory metadata for the embedding layer (file scanning
    /// itself lives outside this crate). Validated when present.
    pub dir: Option<String>,
    pub localized: bool,
    pub default_locale: Option<String>,
    pub draft_field: Option<String>,
    /// `None` means search is not declared; `Some` is the ordered field
    /// list (earlier fields weigh more). `"body"` names the markdown body.
    pub search_fields: Option<Vec<String>>,
    pub references: Vec<ReferenceDecl>,
}

impl CollectionDecl {
    pub fn new(
        name: impl Into<String>,
        kind: CollectionKind,
        runtime: Runtime,
        schema: Schema,
    ) -> CollectionDecl {
        CollectionDecl {
            name: name.into(),
            kind,
            runtime,
            schema,
            trust: None,
            dir: None,
            localized: false,
            default_locale: None,
            draft_field: None,
            search_fields: None,
            references: Vec::new(),
        }
    }

    /// Required for `Content` collections, rejected for `Data` ones.
    pub fn trust(mut self, trust: Trust) -> CollectionDecl {
        self.trust = Some(trust);
        self
    }

    pub fn dir(mut self, dir: impl Into<String>) -> CollectionDecl {
        self.dir = Some(dir.into());
        self
    }

    /// Entries carry a locale dimension; `default_locale` is the fallback
    /// version served when a requested locale has no entry. Locale strings
    /// are compared exactly — canonicalization belongs to the i18n layer.
    pub fn localized(mut self, default_locale: impl Into<String>) -> CollectionDecl {
        self.localized = true;
        self.default_locale = Some(default_locale.into());
        self
    }

    /// Boolean schema field marking drafts. Drafts stay in collections and
    /// search results with their marker; hiding them is the caller's call.
    pub fn draft_field(mut self, field: impl Into<String>) -> CollectionDecl {
        self.draft_field = Some(field.into());
        self
    }

    pub fn search_fields(mut self, fields: Vec<&str>) -> CollectionDecl {
        self.search_fields = Some(fields.into_iter().map(str::to_string).collect());
        self
    }

    /// The field holds one entry id of `collection`.
    pub fn reference(
        mut self,
        field: impl Into<String>,
        collection: impl Into<String>,
    ) -> CollectionDecl {
        self.references.push(ReferenceDecl {
            field: field.into(),
            collection: collection.into(),
            many: false,
        });
        self
    }

    /// The field holds a list of entry ids of `collection`.
    pub fn reference_many(
        mut self,
        field: impl Into<String>,
        collection: impl Into<String>,
    ) -> CollectionDecl {
        self.references.push(ReferenceDecl {
            field: field.into(),
            collection: collection.into(),
            many: true,
        });
        self
    }

    pub(crate) fn schema_field(&self, field: &str) -> Option<&Schema> {
        self.schema
            .object_fields()?
            .iter()
            .find(|(name, _)| name == field)
            .map(|(_, schema)| schema)
    }

    /// Single-collection declaration checks. Cross-collection checks
    /// (duplicate names, reference targets) live in `Collections::build`.
    pub(crate) fn validate(&self) -> Result<()> {
        let name = &self.name;
        if !valid_collection_name(name) {
            return Err(ContentError::declaration(format!(
                "collection name {name:?} is not usable; use letters, digits, \
                 '-' or '_' starting with a letter"
            )));
        }
        match (self.kind, self.trust) {
            (CollectionKind::Content, None) => {
                return Err(ContentError::declaration(format!(
                    "collection {name:?} is markdown (type content) but declares no trust; \
                     add .trust(Trust::Author) to state the author controls these files"
                )));
            }
            (CollectionKind::Data, Some(_)) => {
                return Err(ContentError::declaration(format!(
                    "collection {name:?} is type data but declares trust; trust applies to \
                     markdown only, remove .trust(..)"
                )));
            }
            _ => {}
        }
        if let Some(dir) = &self.dir {
            validate_dir(name, dir)?;
        }
        if self.localized {
            match &self.default_locale {
                Some(locale) if valid_locale(locale) => {}
                _ => {
                    return Err(ContentError::declaration(format!(
                        "collection {name:?} is localized but its default locale is missing \
                         or malformed; declare .localized(\"en\") with a locale tag"
                    )));
                }
            }
        } else if self.default_locale.is_some() {
            return Err(ContentError::declaration(format!(
                "collection {name:?} declares a default locale but is not localized; \
                 use .localized(..) or drop the default locale"
            )));
        }
        if let Some(field) = &self.draft_field {
            match self.schema_field(field) {
                Some(schema) if is_boolean_like(schema) => {}
                Some(schema) => {
                    return Err(ContentError::declaration(format!(
                        "collection {name:?}: draft field {field:?} has a {} schema; \
                         declare it boolean (optionally optional)",
                        schema.kind()
                    )));
                }
                None => return Err(self.missing_field("draft field", field)),
            }
        }
        if let Some(fields) = &self.search_fields {
            self.validate_search_fields(fields)?;
        }
        let mut seen: Vec<&str> = Vec::new();
        for reference in &self.references {
            if seen.contains(&reference.field.as_str()) {
                return Err(ContentError::declaration(format!(
                    "collection {name:?} declares field {:?} as a reference twice; \
                     keep one reference declaration per field",
                    reference.field
                )));
            }
            seen.push(&reference.field);
            self.validate_reference(reference)?;
        }
        Ok(())
    }

    fn missing_field(&self, what: &str, field: &str) -> ContentError {
        ContentError::declaration(format!(
            "collection {:?}: {what} {field:?} is not a field of its schema; \
             add {field:?} to the schema object or fix the declaration",
            self.name
        ))
    }

    fn validate_search_fields(&self, fields: &[String]) -> Result<()> {
        let name = &self.name;
        if fields.is_empty() {
            return Err(ContentError::declaration(format!(
                "collection {name:?} declares search with no fields; name at least one \
                 field, or drop .search_fields(..) to leave search undeclared"
            )));
        }
        let mut seen: Vec<&str> = Vec::new();
        for field in fields {
            if seen.contains(&field.as_str()) {
                return Err(ContentError::declaration(format!(
                    "collection {name:?} lists search field {field:?} twice; \
                     list each search field once, in weight order"
                )));
            }
            seen.push(field);
            if field == "body" {
                if self.kind != CollectionKind::Content {
                    return Err(ContentError::declaration(format!(
                        "collection {name:?} searches \"body\" but is type data and has no \
                         body; remove \"body\" from its search fields"
                    )));
                }
            } else if self.schema_field(field).is_none() {
                return Err(self.missing_field("search field", field));
            }
        }
        Ok(())
    }

    fn validate_reference(&self, reference: &ReferenceDecl) -> Result<()> {
        let name = &self.name;
        let Some(schema) = self.schema_field(&reference.field) else {
            return Err(self.missing_field("reference field", &reference.field));
        };
        let inner = unwrap_optional(schema);
        let shape_ok = if reference.many {
            matches!(inner, Schema::Array { inner, .. } if is_id_like(unwrap_optional(inner)))
        } else {
            is_id_like(inner)
        };
        if !shape_ok {
            let expected = if reference.many {
                "an array of string ids"
            } else {
                "a string id"
            };
            return Err(ContentError::declaration(format!(
                "collection {name:?}: reference field {:?} must be {expected} in the \
                 schema (optionally optional), but it is {}; fix the schema or the \
                 reference declaration",
                reference.field,
                schema.kind()
            )));
        }
        Ok(())
    }
}

pub(crate) fn unwrap_optional(schema: &Schema) -> &Schema {
    match schema {
        Schema::Optional(inner) => unwrap_optional(inner),
        other => other,
    }
}

fn is_boolean_like(schema: &Schema) -> bool {
    matches!(unwrap_optional(schema), Schema::Boolean)
}

fn is_id_like(schema: &Schema) -> bool {
    matches!(schema, Schema::String { .. })
}

pub(crate) fn valid_collection_name(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Locale tags are opaque strings here (the i18n crate owns BCP 47), but
/// they must be tag-shaped so manifest keys and paths stay sane.
pub(crate) fn valid_locale(locale: &str) -> bool {
    !locale.is_empty()
        && locale.len() <= 35
        && locale
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !locale.starts_with('-')
        && !locale.ends_with('-')
}

/// Entry ids are slugs: `/`-separated segments of letters, digits and
/// `-._~`, no empty/dot segments, no whitespace or URL-reserved marks.
pub(crate) fn valid_entry_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 512
        && id.split('/').all(|segment| {
            !segment.is_empty()
                && segment != "."
                && segment != ".."
                && segment
                    .chars()
                    .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | '~'))
        })
}

/// `dir` is embedding metadata: relative, inside the app, never a
/// reserved directory (spec C-02).
fn validate_dir(collection: &str, dir: &str) -> Result<()> {
    let bad = |why: &str| {
        ContentError::declaration(format!(
            "collection {collection:?}: dir {dir:?} {why}; declare a relative \
             directory inside the app, e.g. \"content/{collection}\""
        ))
    };
    if dir.is_empty() {
        return Err(bad("is empty"));
    }
    if dir.starts_with('/') || dir.contains('\\') {
        return Err(bad("must be a relative path with '/' separators"));
    }
    for segment in dir.split('/') {
        if segment.is_empty() || segment == "." {
            return Err(bad("contains an empty or '.' segment"));
        }
        if segment == ".." {
            return Err(bad("escapes the app with '..'"));
        }
        if matches!(segment, ".kamski" | "node_modules" | ".git") {
            return Err(bad("points into a reserved directory"));
        }
    }
    Ok(())
}
