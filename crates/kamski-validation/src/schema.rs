use crate::checks::normalize_mime_types;
use crate::{DeclarationError, Issue, Value, validate};

#[derive(Clone, Debug, PartialEq)]
pub enum Schema {
    String {
        min_length: Option<usize>,
        max_length: Option<usize>,
        pattern: Option<String>,
    },
    Number {
        int: bool,
        min: Option<f64>,
        max: Option<f64>,
    },
    Boolean,
    Null,
    Literal(Value),
    Email,
    Date,
    Object(Vec<(String, Schema)>),
    Array {
        inner: Box<Schema>,
        min_length: Option<usize>,
        max_length: Option<usize>,
    },
    Optional(Box<Schema>),
    Union(Vec<Schema>),
    CoerceNumber {
        int: bool,
        min: Option<f64>,
        max: Option<f64>,
    },
    CoerceBoolean,
    /// An uploaded file (spec V-01), meaningful only inside a multipart
    /// body. The validated value is the file object the transport built:
    /// `{name: string, type: string, size: number, ...}`; extra keys
    /// (the readable payload the transport attached) pass through.
    /// `types` holds normalized MIME essences (see `file`).
    File {
        max_size: Option<u64>,
        types: Option<Vec<String>>,
    },
    /// A reference to an entry of a named content collection (spec
    /// C-03). The validated value is the id string itself; resolving it
    /// to an entry is the content layer's job.
    Reference {
        collection: String,
    },
    /// A schema with no description (spec V-02): the Rust stand-in for a
    /// hand-written schema. It validates exactly like the inner schema,
    /// but `description()` is `None` for it and for every composite
    /// containing it, so placement rules that need a description
    /// (OpenAPI, form metadata, transport placement) reject it.
    Undescribed(Box<Schema>),
}

pub fn string() -> Schema {
    Schema::String {
        min_length: None,
        max_length: None,
        pattern: None,
    }
}

pub fn number() -> Schema {
    Schema::Number {
        int: false,
        min: None,
        max: None,
    }
}

pub fn boolean() -> Schema {
    Schema::Boolean
}

pub fn null() -> Schema {
    Schema::Null
}

pub fn literal(value: Value) -> Schema {
    Schema::Literal(value)
}

pub fn email() -> Schema {
    Schema::Email
}

pub fn date() -> Schema {
    Schema::Date
}

/// Panics on duplicate field names: a declaration with the same key twice
/// has no well-defined meaning, so it is rejected where it is written.
/// Field names are ordinary keys, including `__proto__` (spec V-07).
pub fn object(fields: Vec<(&str, Schema)>) -> Schema {
    let mut seen: Vec<&str> = Vec::new();
    for (name, _) in &fields {
        assert!(
            !seen.contains(name),
            "object schema declares field {name:?} twice; remove the duplicate declaration"
        );
        seen.push(name);
    }
    Schema::Object(
        fields
            .into_iter()
            .map(|(name, schema)| (name.to_string(), schema))
            .collect(),
    )
}

pub fn array(inner: Schema) -> Schema {
    Schema::Array {
        inner: Box::new(inner),
        min_length: None,
        max_length: None,
    }
}

pub fn optional(inner: Schema) -> Schema {
    Schema::Optional(Box::new(inner))
}

/// Panics on an empty branch list: a union of nothing can never match,
/// which is a declaration mistake, not a runtime outcome.
pub fn union(branches: Vec<Schema>) -> Schema {
    assert!(
        !branches.is_empty(),
        "union schema declares no branches; add at least one branch schema"
    );
    Schema::Union(branches)
}

pub fn coerce_number() -> Schema {
    Schema::CoerceNumber {
        int: false,
        min: None,
        max: None,
    }
}

pub fn coerce_boolean() -> Schema {
    Schema::CoerceBoolean
}

/// Options for `file` (spec V-01). Unset options are simply absent from
/// the schema and its description.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FileOptions {
    /// Largest accepted `size` in bytes; exactly `max_size` is accepted.
    pub max_size: Option<u64>,
    /// Accepted MIME types. Each entry is normalized to its essence at
    /// declaration time (parameters dropped, trimmed, lowercased), and
    /// the uploaded file's type is matched by essence the same way.
    pub types: Option<Vec<String>>,
}

/// Declare an uploaded-file schema. A malformed or empty `types` list is
/// a declaration error: it could never match, or names no MIME type.
/// The options are snapshotted (spec V-05); mutating the caller's copy
/// afterwards does not change the schema.
pub fn file(options: FileOptions) -> Result<Schema, DeclarationError> {
    let types = match options.types {
        Some(types) => Some(normalize_mime_types(&types)?),
        None => None,
    };
    Ok(Schema::File {
        max_size: options.max_size,
        types,
    })
}

/// Declare a reference to an entry of `collection` (spec C-03). An empty
/// or whitespace-bearing collection name is a declaration error.
pub fn reference(collection: &str) -> Result<Schema, DeclarationError> {
    if collection.is_empty()
        || collection
            .chars()
            .any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(DeclarationError(format!(
            "reference schema: collection name {collection:?} is empty or contains whitespace; \
             declare the name of the target collection"
        )));
    }
    Ok(Schema::Reference {
        collection: collection.to_string(),
    })
}

/// Wrap a schema so it carries no description (spec V-02), as a
/// hand-written schema would. Validation is unchanged.
pub fn undescribed(inner: Schema) -> Schema {
    Schema::Undescribed(Box::new(inner))
}

fn inapplicable(constraint: &str, kind: &str, applies_to: &str) -> DeclarationError {
    DeclarationError(format!(
        "{constraint} does not apply to a {kind} schema; it applies to {applies_to} schemas. \
         Remove {constraint} or change the schema kind"
    ))
}

impl Schema {
    pub fn min_length(mut self, n: usize) -> Result<Schema, DeclarationError> {
        match &mut self {
            Schema::String {
                min_length,
                max_length,
                ..
            }
            | Schema::Array {
                min_length,
                max_length,
                ..
            } => {
                if let Some(max) = *max_length
                    && n > max
                {
                    return Err(DeclarationError(format!(
                        "{} schema: min_length {n} exceeds max_length {max}; \
                         lower min_length or raise max_length",
                        self.kind()
                    )));
                }
                *min_length = Some(n);
                Ok(self)
            }
            _ => Err(inapplicable("min_length", self.kind(), "string and array")),
        }
    }

    pub fn max_length(mut self, n: usize) -> Result<Schema, DeclarationError> {
        match &mut self {
            Schema::String {
                min_length,
                max_length,
                ..
            }
            | Schema::Array {
                min_length,
                max_length,
                ..
            } => {
                if let Some(min) = *min_length
                    && n < min
                {
                    return Err(DeclarationError(format!(
                        "{} schema: max_length {n} is below min_length {min}; \
                         raise max_length or lower min_length",
                        self.kind()
                    )));
                }
                *max_length = Some(n);
                Ok(self)
            }
            _ => Err(inapplicable("max_length", self.kind(), "string and array")),
        }
    }

    /// The pattern is a Rust `regex` pattern, matched as an unanchored
    /// search (like JavaScript `RegExp.prototype.test`). It is compiled
    /// here so an invalid pattern is a declaration error, and compiled
    /// patterns are cached for validation, so a schema keeps no match
    /// state between calls (spec V-06). Note the dialect differs from
    /// JavaScript: no lookaround or backreferences, and classes such as
    /// `\d` are Unicode-aware by default.
    pub fn pattern(mut self, pattern: &str) -> Result<Schema, DeclarationError> {
        match &mut self {
            Schema::String { pattern: slot, .. } => {
                regex::Regex::new(pattern).map_err(|e| {
                    DeclarationError(format!(
                        "string schema: pattern {pattern:?} is not a valid regular expression ({e}); \
                         fix the pattern (note: lookaround and backreferences are not supported)"
                    ))
                })?;
                *slot = Some(pattern.to_string());
                Ok(self)
            }
            _ => Err(inapplicable("pattern", self.kind(), "string")),
        }
    }

    pub fn int(mut self) -> Result<Schema, DeclarationError> {
        match &mut self {
            Schema::Number { int, .. } | Schema::CoerceNumber { int, .. } => {
                *int = true;
                Ok(self)
            }
            _ => Err(inapplicable("int", self.kind(), "number and coerce_number")),
        }
    }

    pub fn min(self, bound: f64) -> Result<Schema, DeclarationError> {
        self.set_bound("min", bound, true)
    }

    pub fn max(self, bound: f64) -> Result<Schema, DeclarationError> {
        self.set_bound("max", bound, false)
    }

    fn set_bound(
        mut self,
        name: &str,
        bound: f64,
        is_min: bool,
    ) -> Result<Schema, DeclarationError> {
        let kind = self.kind();
        let (min, max) = match &mut self {
            Schema::Number { min, max, .. } | Schema::CoerceNumber { min, max, .. } => (min, max),
            _ => {
                return Err(inapplicable(name, kind, "number and coerce_number"));
            }
        };
        if !bound.is_finite() {
            return Err(DeclarationError(format!(
                "{kind} schema: {name} must be a finite number, got {bound}; \
                 declare a finite bound or drop {name}"
            )));
        }
        let (slot, other) = if is_min { (min, *max) } else { (max, *min) };
        if let Some(other) = other
            && ((is_min && bound > other) || (!is_min && bound < other))
        {
            return Err(DeclarationError(format!(
                "{kind} schema: min/max bounds contradict each other ({name} {bound} against {other}); \
                 declare min <= max"
            )));
        }
        *slot = Some(bound);
        Ok(self)
    }

    /// Largest accepted file size in bytes (spec V-01); file schemas only.
    pub fn max_size(mut self, n: u64) -> Result<Schema, DeclarationError> {
        match &mut self {
            Schema::File { max_size, .. } => {
                *max_size = Some(n);
                Ok(self)
            }
            _ => Err(inapplicable("max_size", self.kind(), "file")),
        }
    }

    /// Accepted MIME types, normalized to essences as in `file`;
    /// file schemas only.
    pub fn file_types(mut self, types: Vec<String>) -> Result<Schema, DeclarationError> {
        match &mut self {
            Schema::File { types: slot, .. } => {
                *slot = Some(normalize_mime_types(&types)?);
                Ok(self)
            }
            _ => Err(inapplicable("file_types", self.kind(), "file")),
        }
    }

    pub fn kind(&self) -> &'static str {
        match self {
            Schema::String { .. } => "string",
            Schema::Number { .. } => "number",
            Schema::Boolean => "boolean",
            Schema::Null => "null",
            Schema::Literal(_) => "literal",
            Schema::Email => "email",
            Schema::Date => "date",
            Schema::Object(_) => "object",
            Schema::Array { .. } => "array",
            Schema::Optional(_) => "optional",
            Schema::Union(_) => "union",
            Schema::CoerceNumber { .. } => "coerce_number",
            Schema::CoerceBoolean => "coerce_boolean",
            Schema::File { .. } => "file",
            Schema::Reference { .. } => "reference",
            Schema::Undescribed(_) => "undescribed",
        }
    }

    pub fn validate(&self, value: &Value) -> Result<Value, Vec<Issue>> {
        validate(self, value)
    }
}
