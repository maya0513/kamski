use crate::catalog::{Catalog, CatalogBuilder, Dictionary, MissingTranslation, validate_key};
use crate::locale::Locale;
use crate::message::{Message, MessageFormat, PlaceholderKind};
use kamski_validation::DeclarationError;
use std::collections::BTreeMap;
use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DictionaryProblemKind {
    MissingKey,
    ExtraKey,
    InvalidMessage,
    PlaceholderMismatch,
}

/// One problem found by [`check_dictionaries`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DictionaryProblem {
    pub locale: Locale,
    pub key: Option<String>,
    pub kind: DictionaryProblemKind,
    pub message: String,
}

impl fmt::Display for DictionaryProblem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

fn problem(
    locale: &Locale,
    key: Option<&str>,
    kind: DictionaryProblemKind,
    message: String,
) -> DictionaryProblem {
    DictionaryProblem {
        locale: locale.clone(),
        key: key.map(str::to_string),
        kind,
        message,
    }
}

/// Check dictionaries against the default locale's key set without building
/// a catalog (the build-time check of spec I-05). Reports every missing,
/// extra, unparseable, and placeholder-mismatched entry across all locales.
/// Regional variants with a declared fallback ancestor may be partial.
pub fn check_dictionaries(
    default_locale: &Locale,
    dictionaries: &[(Locale, Dictionary)],
    format: MessageFormat,
    missing: MissingTranslation,
) -> Vec<DictionaryProblem> {
    let mut problems = Vec::new();
    let declared: Vec<&Locale> = dictionaries.iter().map(|(locale, _)| locale).collect();
    let Some((_, default_dict)) = dictionaries
        .iter()
        .find(|(locale, _)| locale == default_locale)
    else {
        problems.push(problem(
            default_locale,
            None,
            DictionaryProblemKind::MissingKey,
            format!(
                "default locale {default_locale} has no dictionary; add one \
                 (it defines the canonical key set)"
            ),
        ));
        return problems;
    };
    let default_messages = parse_all(default_locale, default_dict, format, &mut problems);

    for (locale, dictionary) in dictionaries {
        if locale == default_locale {
            continue;
        }
        let messages = parse_all(locale, dictionary, format, &mut problems);
        let partial_allowed = missing == MissingTranslation::FallbackToDefault
            || locale
                .fallback_chain()
                .iter()
                .skip(1)
                .any(|ancestor| declared.contains(&ancestor));
        for key in default_dict.keys() {
            if !dictionary.contains_key(key) && !partial_allowed {
                problems.push(problem(
                    locale,
                    Some(key),
                    DictionaryProblemKind::MissingKey,
                    format!(
                        "locale {locale} is missing key {key:?} present in \
                         default {default_locale}; translate it or declare \
                         missingTranslation fallback"
                    ),
                ));
            }
        }
        for key in dictionary.keys() {
            if !default_dict.contains_key(key) {
                problems.push(problem(
                    locale,
                    Some(key),
                    DictionaryProblemKind::ExtraKey,
                    format!(
                        "locale {locale} declares key {key:?} absent from \
                         default {default_locale}; add it to the default \
                         dictionary or remove it here"
                    ),
                ));
                continue;
            }
            if let (Some(message), Some(default_message)) =
                (messages.get(key), default_messages.get(key))
            {
                check_placeholders(
                    locale,
                    default_locale,
                    key,
                    message,
                    default_message,
                    &mut problems,
                );
            }
        }
    }
    problems
}

fn parse_all(
    locale: &Locale,
    dictionary: &Dictionary,
    format: MessageFormat,
    problems: &mut Vec<DictionaryProblem>,
) -> BTreeMap<String, Message> {
    let mut messages = BTreeMap::new();
    for (key, source) in dictionary {
        if let Err(reason) = validate_key(key) {
            problems.push(problem(
                locale,
                Some(key),
                DictionaryProblemKind::InvalidMessage,
                format!("locale {locale}: {reason}"),
            ));
            continue;
        }
        match Message::parse(source, format) {
            Ok(message) => {
                messages.insert(key.clone(), message);
            }
            Err(error) => problems.push(problem(
                locale,
                Some(key),
                DictionaryProblemKind::InvalidMessage,
                format!("locale {locale} key {key:?}: {error}"),
            )),
        }
    }
    messages
}

fn check_placeholders(
    locale: &Locale,
    default_locale: &Locale,
    key: &str,
    message: &Message,
    default_message: &Message,
    problems: &mut Vec<DictionaryProblem>,
) {
    let mine = message.placeholders();
    let theirs = default_message.placeholders();
    for (name, kind) in &theirs {
        match mine.get(name) {
            None => problems.push(problem(
                locale,
                Some(key),
                DictionaryProblemKind::PlaceholderMismatch,
                format!(
                    "locale {locale} key {key:?} drops placeholder {{{name}}} \
                     present in default {default_locale}; keep every \
                     placeholder so callers pass the same arguments"
                ),
            )),
            Some(my_kind) if !my_kind.compatible(*kind) => {
                problems.push(problem(
                    locale,
                    Some(key),
                    DictionaryProblemKind::PlaceholderMismatch,
                    format!(
                        "locale {locale} key {key:?} uses placeholder \
                         {{{name}}} as {} but default {default_locale} uses \
                         it as {}; agree on one kind",
                        my_kind.name(),
                        kind.name()
                    ),
                ));
            }
            _ => {}
        }
    }
    for name in mine.keys() {
        if !theirs.contains_key(name) {
            problems.push(problem(
                locale,
                Some(key),
                DictionaryProblemKind::PlaceholderMismatch,
                format!(
                    "locale {locale} key {key:?} adds placeholder {{{name}}} \
                     absent from default {default_locale}; remove it or add \
                     it to the default message"
                ),
            ));
        }
    }
    let _ = PlaceholderKind::Simple;
}

pub(crate) fn build(builder: CatalogBuilder) -> Result<Catalog, DeclarationError> {
    let CatalogBuilder {
        default_locale,
        format,
        missing,
        prefix_default_locale: prefix,
        formatter,
        dictionaries,
        overrides,
    } = builder;
    let mut errors: Vec<String> = Vec::new();

    // Duplicate locales/keys are declaration errors, not last-wins.
    let mut locales: Vec<Locale> = Vec::new();
    let mut dicts: Vec<(Locale, Dictionary)> = Vec::new();
    for (locale, entries) in dictionaries {
        if locales.contains(&locale) {
            errors.push(format!(
                "locale {locale} is declared twice (case differences still \
                 collide after canonicalization); merge its dictionaries"
            ));
            continue;
        }
        locales.push(locale.clone());
        let mut dictionary = Dictionary::new();
        for (key, message) in entries {
            if dictionary.insert(key.clone(), message).is_some() {
                errors.push(format!(
                    "locale {locale} declares key {key:?} twice; keep one"
                ));
            }
        }
        dicts.push((locale, dictionary));
    }
    if dicts.is_empty() {
        errors.push("no dictionaries declared; add at least the default locale's".to_string());
    }
    for locale in &locales {
        if let Err(error) = formatter.ensure_supported(locale) {
            errors.push(error.0);
        }
    }
    errors.extend(
        check_dictionaries(&default_locale, &dicts, format, missing)
            .into_iter()
            .map(|p| p.message),
    );

    // Overrides: partial by design; parse-checked, and placeholders must
    // agree with the main dictionary when the key exists there.
    let default_messages: BTreeMap<String, Message> = dicts
        .iter()
        .find(|(locale, _)| *locale == default_locale)
        .map(|(_, dict)| {
            dict.iter()
                .filter_map(|(key, source)| {
                    Message::parse(source, format)
                        .ok()
                        .map(|m| (key.clone(), m))
                })
                .collect()
        })
        .unwrap_or_default();
    let mut override_messages: BTreeMap<Locale, BTreeMap<String, Message>> = BTreeMap::new();
    for (locale, entries) in overrides {
        if !locales.contains(&locale) {
            errors.push(format!(
                "overrides declared for undeclared locale {locale}; add its \
                 dictionary first or remove the overrides"
            ));
            continue;
        }
        let slot = override_messages.entry(locale.clone()).or_default();
        for (key, source) in entries {
            if let Err(reason) = validate_key(&key) {
                errors.push(format!("locale {locale} overrides: {reason}"));
                continue;
            }
            match Message::parse(&source, format) {
                Ok(message) => {
                    if let Some(default_message) = default_messages.get(&key) {
                        let mut problems = Vec::new();
                        check_placeholders(
                            &locale,
                            &default_locale,
                            &key,
                            &message,
                            default_message,
                            &mut problems,
                        );
                        errors.extend(problems.into_iter().map(|p| p.message));
                    }
                    if slot.insert(key.clone(), message).is_some() {
                        errors.push(format!(
                            "locale {locale} overrides key {key:?} twice; keep one"
                        ));
                    }
                }
                Err(error) => errors.push(format!("locale {locale} override key {key:?}: {error}")),
            }
        }
    }

    if !errors.is_empty() {
        return Err(DeclarationError(format!(
            "i18n catalog declaration has {} problem(s):\n- {}",
            errors.len(),
            errors.join("\n- ")
        )));
    }

    let messages = dicts
        .into_iter()
        .map(|(locale, dict)| {
            let parsed = dict
                .into_iter()
                .map(|(key, source)| {
                    let message = Message::parse(&source, format).expect("checked above");
                    (key, message)
                })
                .collect();
            (locale, parsed)
        })
        .collect();
    Ok(Catalog {
        default_locale,
        locales,
        messages,
        overrides: override_messages,
        format,
        missing,
        prefix_default_locale: prefix,
        formatter,
    })
}
