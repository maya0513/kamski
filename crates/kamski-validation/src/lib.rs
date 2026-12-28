//! Declaration-shaped validation for kamski (Rust prototype).
//!
//! A `Schema` is a plain value built with the builder functions below.
//! Constraint methods return `Result<Schema, DeclarationError>`: applying a
//! constraint to a kind it does not belong to, or declaring contradictory
//! bounds, is a declaration error at build time, never silently ignored.
//! The plain builders (`object`, `union`, ...) return `Schema` directly and
//! panic on a malformed declaration (duplicate object keys, empty union),
//! since their contract signature has no error channel.

mod checks;
mod issue;
mod validate;

pub use issue::{DeclarationError, Issue, PathSegment};
pub use serde_json::{Map, Value};
pub use validate::validate;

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
    /// here so an invalid pattern is a declaration error. Note the dialect
    /// differs from JavaScript: no lookaround or backreferences, and
    /// classes such as `\d` are Unicode-aware by default.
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
        }
    }

    pub fn object_fields(&self) -> Option<&[(String, Schema)]> {
        match self {
            Schema::Object(fields) => Some(fields),
            _ => None,
        }
    }

    /// Whether this schema can accept a single path segment / query value,
    /// which arrives as a string (spec B-10): string-like kinds, string
    /// literals, unions of string-like branches, optionally wrapped.
    pub fn is_string_like(&self) -> bool {
        match self {
            Schema::String { .. }
            | Schema::Email
            | Schema::Date
            | Schema::CoerceNumber { .. }
            | Schema::CoerceBoolean => true,
            Schema::Literal(value) => value.is_string(),
            Schema::Optional(inner) => inner.is_string_like(),
            Schema::Union(branches) => {
                !branches.is_empty() && branches.iter().all(Schema::is_string_like)
            }
            _ => false,
        }
    }

    /// Whether this schema is an array of string-like elements, as a rest
    /// parameter requires (spec B-10). An optional-wrapped array and
    /// optional elements do not qualify.
    pub fn is_string_array(&self) -> bool {
        match self {
            Schema::Array { inner, .. } => inner.is_string_like() && !inner.accepts_undefined(),
            _ => false,
        }
    }

    /// Whether a query key declared with this schema collects repeated
    /// values into an array (spec R-8): array, optionally/union wrapped.
    pub fn is_array_like(&self) -> bool {
        match self {
            Schema::Array { .. } => true,
            Schema::Optional(inner) => inner.is_array_like(),
            Schema::Union(branches) => branches.iter().any(Schema::is_array_like),
            _ => false,
        }
    }

    /// Whether absence (a missing object key) is acceptable: `optional`,
    /// or a union with a branch that accepts absence.
    pub fn accepts_undefined(&self) -> bool {
        match self {
            Schema::Optional(_) => true,
            Schema::Union(branches) => branches.iter().any(Schema::accepts_undefined),
            _ => false,
        }
    }

    pub fn validate(&self, value: &Value) -> Result<Value, Vec<Issue>> {
        validate(self, value)
    }
}
