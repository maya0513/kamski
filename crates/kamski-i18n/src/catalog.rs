use crate::error::FormatError;
use crate::format::{DefaultFormatter, LocaleFormatter};
use crate::locale::Locale;
use crate::message::{Args, Message, MessageFormat};
use kamski_validation::DeclarationError;
use std::collections::BTreeMap;
use std::sync::Arc;

/// What happens when a locale's dictionary lacks a key the default has.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum MissingTranslation {
    /// Construction fails: every base locale must be complete.
    #[default]
    Error,
    /// Missing keys render the default locale's message.
    FallbackToDefault,
}

/// One locale's messages: key -> message source.
pub type Dictionary = BTreeMap<String, String>;

type Entries = Vec<(String, String)>;

pub(crate) fn validate_key(key: &str) -> Result<(), String> {
    let valid = !key.is_empty()
        && key.split('.').all(|segment| {
            !segment.is_empty()
                && segment
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        });
    if valid {
        Ok(())
    } else {
        Err(format!(
            "message key {key:?} is invalid; use dot-separated segments of \
             letters, digits, '_' or '-', e.g. \"nav.home\""
        ))
    }
}

/// A validated set of dictionaries. Construction checks every locale
/// against the default (missing/extra keys, placeholder agreement, parse
/// errors, formatter support) and reports all problems at once, so a broken
/// translation fails at startup instead of on a reader's request.
/// Regional variants whose fallback ancestor is also declared (e.g.
/// `ja-JP` alongside `ja`, or `en-GB` alongside default `en`) may override
/// a subset of keys; the rest resolve through the ancestor.
pub struct Catalog {
    pub(crate) default_locale: Locale,
    pub(crate) locales: Vec<Locale>,
    pub(crate) messages: BTreeMap<Locale, BTreeMap<String, Message>>,
    pub(crate) overrides: BTreeMap<Locale, BTreeMap<String, Message>>,
    pub(crate) format: MessageFormat,
    pub(crate) missing: MissingTranslation,
    pub(crate) prefix_default_locale: bool,
    pub(crate) formatter: Arc<dyn LocaleFormatter>,
}

impl std::fmt::Debug for Catalog {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Catalog")
            .field("default_locale", &self.default_locale)
            .field("locales", &self.locales)
            .field("format", &self.format)
            .field("missing", &self.missing)
            .finish_non_exhaustive()
    }
}

pub struct CatalogBuilder {
    pub(crate) default_locale: Locale,
    pub(crate) format: MessageFormat,
    pub(crate) missing: MissingTranslation,
    pub(crate) prefix_default_locale: bool,
    pub(crate) formatter: Arc<dyn LocaleFormatter>,
    pub(crate) dictionaries: Vec<(Locale, Entries)>,
    pub(crate) overrides: Vec<(Locale, Entries)>,
}

impl Catalog {
    pub fn builder(default_locale: Locale) -> CatalogBuilder {
        CatalogBuilder {
            default_locale,
            format: MessageFormat::Icu,
            missing: MissingTranslation::Error,
            prefix_default_locale: false,
            formatter: Arc::new(DefaultFormatter),
            dictionaries: Vec::new(),
            overrides: Vec::new(),
        }
    }

    /// Default options: ICU messages, missing keys are an error, the
    /// default locale has no path prefix, built-in en/ja formatter.
    pub fn new(
        default_locale: Locale,
        dictionaries: Vec<(Locale, Dictionary)>,
    ) -> Result<Catalog, DeclarationError> {
        let mut builder = Catalog::builder(default_locale);
        for (locale, dictionary) in dictionaries {
            builder = builder.add_dictionary(locale, dictionary);
        }
        builder.build()
    }

    /// Build from JSON of the shape `{"en": {"nav.home": "Home"}, ...}`.
    pub fn from_json(default_locale: Locale, json: &str) -> Result<Catalog, DeclarationError> {
        let value: serde_json::Value = serde_json::from_str(json).map_err(|e| {
            DeclarationError(format!(
                "dictionary JSON does not parse: {e}; expected an object \
                 mapping locale -> key -> message"
            ))
        })?;
        let object = value.as_object().ok_or_else(|| {
            DeclarationError(
                "dictionary JSON must be an object mapping locale -> key -> \
                 message"
                    .to_string(),
            )
        })?;
        let mut builder = Catalog::builder(default_locale);
        for (locale_text, entries) in object {
            let locale = Locale::parse(locale_text)?;
            let entries = entries.as_object().ok_or_else(|| {
                DeclarationError(format!(
                    "dictionary for locale {locale} must be an object \
                     mapping key -> message"
                ))
            })?;
            let mut dictionary = Dictionary::new();
            for (key, message) in entries {
                let message = message.as_str().ok_or_else(|| {
                    DeclarationError(format!(
                        "message {key:?} for locale {locale} must be a string"
                    ))
                })?;
                dictionary.insert(key.clone(), message.to_string());
            }
            builder = builder.add_dictionary(locale, dictionary);
        }
        builder.build()
    }

    pub fn default_locale(&self) -> &Locale {
        &self.default_locale
    }

    pub fn locales(&self) -> &[Locale] {
        &self.locales
    }

    pub fn message_format(&self) -> MessageFormat {
        self.format
    }

    pub fn missing_translation(&self) -> MissingTranslation {
        self.missing
    }

    pub fn prefix_default_locale(&self) -> bool {
        self.prefix_default_locale
    }

    /// The default locale's keys: the canonical key set.
    pub fn keys(&self) -> Vec<&str> {
        self.messages
            .get(&self.default_locale)
            .map(|dict| dict.keys().map(String::as_str).collect())
            .unwrap_or_default()
    }

    /// The declared locale a request resolves to through the fallback
    /// chain (`ja-JP` -> declared `ja`), if any.
    pub fn resolve_locale(&self, requested: &Locale) -> Option<Locale> {
        requested
            .fallback_chain()
            .into_iter()
            .find(|locale| self.messages.contains_key(locale))
    }

    pub fn has(&self, locale: &Locale, key: &str) -> bool {
        for ancestor in locale.fallback_chain() {
            if let Some(dict) = self.messages.get(&ancestor)
                && dict.contains_key(key)
            {
                return true;
            }
        }
        self.missing == MissingTranslation::FallbackToDefault
            && self
                .messages
                .get(&self.default_locale)
                .is_some_and(|dict| dict.contains_key(key))
    }

    /// Format `key` for `locale`, resolving through the fallback chain and
    /// (when declared) the default locale. Formatting uses the locale the
    /// message came from, so plural rules match the message language.
    pub fn t(&self, locale: &Locale, key: &str, args: &Args) -> Result<String, FormatError> {
        let mut resolved_any = false;
        for ancestor in locale.fallback_chain() {
            if let Some(dict) = self.messages.get(&ancestor) {
                resolved_any = true;
                if let Some(message) = dict.get(key) {
                    return message.format(&ancestor, args, self.formatter.as_ref());
                }
            }
        }
        if !resolved_any {
            return Err(FormatError::new(format!(
                "unknown locale {locale}; declared locales are {} — \
                 negotiate the request locale against them first",
                self.locales
                    .iter()
                    .map(Locale::as_str)
                    .collect::<Vec<_>>()
                    .join(", ")
            )));
        }
        let default_dict = &self.messages[&self.default_locale];
        match default_dict.get(key) {
            Some(message) if self.missing == MissingTranslation::FallbackToDefault => {
                message.format(&self.default_locale, args, self.formatter.as_ref())
            }
            Some(_) => Err(FormatError::new(format!(
                "message {key:?} has no translation for locale {locale} and \
                 missingTranslation is error; add the key to that dictionary \
                 or declare FallbackToDefault"
            ))),
            None => Err(FormatError::new(format!(
                "unknown message key {key:?}; it is not in the default ({}) \
                 dictionary",
                self.default_locale
            ))),
        }
    }

    /// A partial override message (validation codes, page messages):
    /// locale chain first, then the default locale's overrides, else
    /// `None` so the caller falls back to its standard text.
    pub fn override_message(
        &self,
        locale: &Locale,
        key: &str,
        args: &Args,
    ) -> Option<Result<String, FormatError>> {
        for ancestor in locale
            .fallback_chain()
            .into_iter()
            .chain(std::iter::once(self.default_locale.clone()))
        {
            if let Some(message) = self.overrides.get(&ancestor).and_then(|dict| dict.get(key)) {
                return Some(message.format(&ancestor, args, self.formatter.as_ref()));
            }
        }
        None
    }

    /// Negotiate an `Accept-Language` header against the declared locales.
    pub fn negotiate(&self, header: Option<&str>) -> Locale {
        crate::negotiate::negotiate(header, &self.locales, &self.default_locale)
    }
}

impl CatalogBuilder {
    pub fn message_format(mut self, format: MessageFormat) -> CatalogBuilder {
        self.format = format;
        self
    }

    pub fn missing_translation(mut self, missing: MissingTranslation) -> CatalogBuilder {
        self.missing = missing;
        self
    }

    pub fn prefix_default_locale(mut self, prefix: bool) -> CatalogBuilder {
        self.prefix_default_locale = prefix;
        self
    }

    pub fn formatter(mut self, formatter: Arc<dyn LocaleFormatter>) -> CatalogBuilder {
        self.formatter = formatter;
        self
    }

    pub fn add(
        mut self,
        locale: Locale,
        entries: impl IntoIterator<Item = (impl Into<String>, impl Into<String>)>,
    ) -> CatalogBuilder {
        self.dictionaries.push((
            locale,
            entries
                .into_iter()
                .map(|(key, message)| (key.into(), message.into()))
                .collect(),
        ));
        self
    }

    pub fn add_dictionary(self, locale: Locale, dictionary: Dictionary) -> CatalogBuilder {
        self.add(locale, dictionary)
    }

    /// Partial overrides for keys outside the main dictionary (validation
    /// codes, page messages). Any subset of keys, in any declared locale.
    pub fn add_overrides(
        mut self,
        locale: Locale,
        entries: impl IntoIterator<Item = (impl Into<String>, impl Into<String>)>,
    ) -> CatalogBuilder {
        self.overrides.push((
            locale,
            entries
                .into_iter()
                .map(|(key, message)| (key.into(), message.into()))
                .collect(),
        ));
        self
    }

    pub fn build(self) -> Result<Catalog, DeclarationError> {
        crate::catalog_build::build(self)
    }
}
