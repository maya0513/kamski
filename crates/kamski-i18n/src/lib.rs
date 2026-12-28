//! Internationalization for kamski (Rust core): locales, message catalogs,
//! ICU MessageFormat subset, `Accept-Language` negotiation, and localized
//! paths/hreflang as pure functions.
//!
//! The default locale's dictionary is canonical: construction fails,
//! listing every problem, when another locale misses or adds keys,
//! disagrees on placeholders, has an unparseable message, or has no
//! formatter support. Regional variants with a declared fallback ancestor
//! may override a subset. Number/date/plural rules are built in for
//! English and Japanese behind the [`LocaleFormatter`] seam; other
//! locales need a supplied formatter and otherwise fail at construction.
//!
//! ```ignore
//! let catalog = Catalog::builder(Locale::parse("en")?)
//!     .add(Locale::parse("en")?, [("hello", "Hello {name}")])
//!     .add(Locale::parse("ja")?, [("hello", "こんにちは {name}")])
//!     .build()?;
//! let text = catalog.t(&locale, "hello", &args!{ name: "Maya" })?;
//! ```

mod catalog;
mod catalog_build;
mod error;
mod format;
mod format_date;
mod format_number;
mod links;
mod locale;
mod macros;
mod message;
mod message_parse;
mod message_parse_branches;
mod negotiate;

pub use catalog::{Catalog, CatalogBuilder, Dictionary, MissingTranslation};
pub use catalog_build::{DictionaryProblem, DictionaryProblemKind, check_dictionaries};
pub use error::{FormatError, MessageParseError};
pub use format::{
    DateStyle, DateTime, DefaultFormatter, LocaleFormatter, NumberStyle, PluralCategory,
};
pub use kamski_validation::DeclarationError;
pub use links::{
    Alternate, HreflangAlternate, SiteOrigin, alternates, hreflang_alternates, localize_path,
    split_locale_path,
};
pub use locale::{Direction, Locale};
pub use message::{ArgValue, Args, Message, MessageFormat, PlaceholderKind};
pub use negotiate::{LanguageRange, negotiate, parse_accept_language};
