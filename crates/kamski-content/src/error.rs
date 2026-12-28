use kamski_validation::{DeclarationError, Issue};
use std::fmt;

/// Every failure this crate reports. Messages name the place, the cause,
/// and how to fix it, matching the workspace-wide declaration-error rule.
#[derive(Clone, Debug, PartialEq)]
pub enum ContentError {
    /// The declaration itself is wrong (trust, search fields, references...).
    Declaration(DeclarationError),
    /// An entry's frontmatter/data failed its collection schema. The
    /// validation issues are kept whole so callers can render them.
    Validation {
        collection: String,
        id: String,
        locale: Option<String>,
        issues: Vec<Issue>,
    },
    /// A referenced entry, a search field value, or similar content-level
    /// check failed (`not_a_reference` and friends live in the message).
    Content(String),
}

impl ContentError {
    pub(crate) fn declaration(message: impl Into<String>) -> ContentError {
        ContentError::Declaration(DeclarationError(message.into()))
    }

    pub(crate) fn content(message: impl Into<String>) -> ContentError {
        ContentError::Content(message.into())
    }
}

impl fmt::Display for ContentError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ContentError::Declaration(error) => write!(f, "{error}"),
            ContentError::Content(message) => write!(f, "{message}"),
            ContentError::Validation {
                collection,
                id,
                locale,
                issues,
            } => {
                let locale = locale.as_deref().unwrap_or("-");
                write!(
                    f,
                    "entry {id:?} (locale {locale}) in collection {collection:?} \
                     does not match its schema: {} issue(s), first: {}",
                    issues.len(),
                    issues.first().map_or("", |issue| issue.message.as_str())
                )
            }
        }
    }
}

impl std::error::Error for ContentError {}

impl From<DeclarationError> for ContentError {
    fn from(error: DeclarationError) -> ContentError {
        ContentError::Declaration(error)
    }
}

pub type Result<T> = std::result::Result<T, ContentError>;
