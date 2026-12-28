use kamski_i18n::{
    Args, Catalog, Dictionary, DictionaryProblemKind, Locale, MessageFormat, MissingTranslation,
    args, check_dictionaries,
};

fn locale(tag: &str) -> Locale {
    Locale::parse(tag).unwrap()
}

fn dict(entries: &[(&str, &str)]) -> Dictionary {
    entries
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

#[test]
fn complete_catalog_formats_and_resolves_regional() {
    let catalog = Catalog::builder(locale("en"))
        .add(locale("en"), [("hello", "Hello {name}"), ("bye", "Bye")])
        .add(
            locale("ja"),
            [("hello", "こんにちは {name}"), ("bye", "さようなら")],
        )
        // Regional variant: partial override allowed.
        .add(locale("en-GB"), [("hello", "Hello {name} (GB)")])
        .build()
        .unwrap();
    assert_eq!(
        catalog
            .t(&locale("ja-JP"), "hello", &args! { name: "Maya" })
            .unwrap(),
        "こんにちは Maya"
    );
    assert_eq!(
        catalog
            .t(&locale("en-GB"), "hello", &args! { name: "Maya" })
            .unwrap(),
        "Hello Maya (GB)"
    );
    assert_eq!(
        catalog.t(&locale("en-GB"), "bye", &Args::new()).unwrap(),
        "Bye"
    );
    assert!(catalog.has(&locale("ja"), "hello"));
    assert!(!catalog.has(&locale("fr"), "hello"));
    assert_eq!(catalog.negotiate(Some("ja-JP")), locale("ja"));
    assert_eq!(catalog.keys(), ["bye", "hello"]);
}

#[test]
fn missing_extra_and_placeholder_problems_all_reported() {
    // Vectors 5.9 / 5.10.
    let error = Catalog::builder(locale("en"))
        .add(locale("en"), [("hello", "Hello {name}"), ("bye", "Bye")])
        .add(locale("ja"), [("hello", "こんにちは"), ("extra", "余分")])
        .build()
        .unwrap_err()
        .to_string();
    assert!(error.contains("missing key \"bye\""), "{error}");
    assert!(error.contains("absent from default"), "{error}");
    assert!(error.contains("drops placeholder {name}"), "{error}");
}

#[test]
fn check_dictionaries_kinds_and_empty() {
    let dictionaries = vec![
        (locale("en"), dict(&[("a", "A {x}")])),
        (locale("ja"), dict(&[("b", "{broken")])),
    ];
    let problems = check_dictionaries(
        &locale("en"),
        &dictionaries,
        MessageFormat::Icu,
        MissingTranslation::Error,
    );
    let kinds: Vec<DictionaryProblemKind> = problems.iter().map(|p| p.kind).collect();
    assert!(kinds.contains(&DictionaryProblemKind::MissingKey));
    assert!(kinds.contains(&DictionaryProblemKind::ExtraKey));
    assert!(kinds.contains(&DictionaryProblemKind::InvalidMessage));

    let empty = vec![(locale("en"), dict(&[])), (locale("ja"), dict(&[]))];
    assert!(
        check_dictionaries(
            &locale("en"),
            &empty,
            MessageFormat::Icu,
            MissingTranslation::Error
        )
        .is_empty()
    );
}

#[test]
fn fallback_policy_and_unknown_locale_key() {
    let catalog = Catalog::builder(locale("en"))
        .missing_translation(MissingTranslation::FallbackToDefault)
        .add(locale("en"), [("hello", "Hello"), ("bye", "Bye")])
        .add(locale("ja"), [("hello", "こんにちは")])
        .build()
        .unwrap();
    assert_eq!(
        catalog.t(&locale("ja"), "bye", &Args::new()).unwrap(),
        "Bye"
    );
    let error = catalog.t(&locale("fr"), "hello", &Args::new()).unwrap_err();
    assert!(error.to_string().contains("unknown locale"), "{error}");
    let error = catalog.t(&locale("ja"), "nope", &Args::new()).unwrap_err();
    assert!(error.to_string().contains("unknown message key"), "{error}");
}

#[test]
fn construction_rejects_duplicates_unsupported_and_missing_default() {
    // Vector 5.1: duplicate locales (case difference) are an error.
    let error = Catalog::builder(locale("en"))
        .add(locale("en"), [("a", "A")])
        .add(locale("EN"), [("a", "A")])
        .build()
        .unwrap_err()
        .to_string();
    assert!(error.contains("declared twice"), "{error}");

    // Unsupported formatter locale fails at construction.
    let error = Catalog::builder(locale("en"))
        .add(locale("en"), [("a", "A")])
        .add(locale("fr"), [("a", "Un")])
        .build()
        .unwrap_err()
        .to_string();
    assert!(
        error.contains("fr") && error.contains("LocaleFormatter"),
        "{error}"
    );

    let error = Catalog::builder(locale("en"))
        .add(locale("ja"), [("a", "あ")])
        .build()
        .unwrap_err()
        .to_string();
    assert!(
        error.contains("default locale en has no dictionary"),
        "{error}"
    );
}

#[test]
fn placeholder_kind_agreement() {
    // Bare {count} in ja may match a plural in en.
    Catalog::builder(locale("en"))
        .add(
            locale("en"),
            [("items", "{count, plural, one {# item} other {# items}}")],
        )
        .add(locale("ja"), [("items", "{count} 件")])
        .build()
        .unwrap();
    // But number vs date is a mismatch.
    let error = Catalog::builder(locale("en"))
        .add(locale("en"), [("when", "{d, date}")])
        .add(locale("ja"), [("when", "{d, number}")])
        .build()
        .unwrap_err()
        .to_string();
    assert!(error.contains("agree on one kind"), "{error}");
}

#[test]
fn overrides_are_partial_and_fall_back() {
    let catalog = Catalog::builder(locale("en"))
        .add(locale("en"), [("hello", "Hello")])
        .add(locale("ja"), [("hello", "こんにちは")])
        .add_overrides(locale("ja"), [("required", "{field} は必須です")])
        .build()
        .unwrap();
    assert_eq!(
        catalog
            .override_message(&locale("ja-JP"), "required", &args! { field: "名前" })
            .unwrap()
            .unwrap(),
        "名前 は必須です"
    );
    assert!(
        catalog
            .override_message(&locale("en"), "required", &args! { field: "name" })
            .is_none()
    );
}

#[test]
fn json_dictionaries() {
    let catalog = Catalog::from_json(
        locale("en"),
        r#"{"en": {"hello": "Hello {name}"}, "ja": {"hello": "こんにちは {name}"}}"#,
    )
    .unwrap();
    assert_eq!(
        catalog
            .t(&locale("ja"), "hello", &args! { name: "Maya" })
            .unwrap(),
        "こんにちは Maya"
    );
    assert!(Catalog::from_json(locale("en"), "[]").is_err());
    assert!(Catalog::from_json(locale("en"), r#"{"en": {"a": 1}}"#).is_err());
}

#[test]
fn simple_format_catalog() {
    let catalog = Catalog::builder(locale("en"))
        .message_format(MessageFormat::Simple)
        .add(locale("en"), [("hello", "Hello {name} {{ok}}")])
        .add(locale("ja"), [("hello", "こんにちは {name} {{ok}}")])
        .build()
        .unwrap();
    assert_eq!(
        catalog
            .t(&locale("en"), "hello", &args! { name: "Maya" })
            .unwrap(),
        "Hello Maya {ok}"
    );
}

#[test]
fn custom_formatter_extends_locale_support() {
    use kamski_i18n::{
        DateStyle, DateTime, DeclarationError, LocaleFormatter, NumberStyle, PluralCategory,
    };
    use std::sync::Arc;

    struct French;
    impl LocaleFormatter for French {
        fn ensure_supported(&self, locale: &Locale) -> Result<(), DeclarationError> {
            match locale.language() {
                "en" | "fr" => Ok(()),
                _ => Err(DeclarationError(format!("no rules for {locale}"))),
            }
        }
        fn format_number(&self, _: &Locale, value: f64, _: &NumberStyle) -> String {
            format!("{value}")
        }
        fn format_date(&self, _: &Locale, _: DateTime, _: DateStyle) -> String {
            String::new()
        }
        fn format_time(&self, _: &Locale, _: DateTime, _: DateStyle) -> String {
            String::new()
        }
        fn plural_category(&self, _: &Locale, _: f64, _: bool) -> PluralCategory {
            PluralCategory::Other
        }
    }

    let catalog = Catalog::builder(locale("en"))
        .formatter(Arc::new(French))
        .add(locale("en"), [("hello", "Hello")])
        .add(locale("fr"), [("hello", "Bonjour")])
        .build()
        .unwrap();
    assert_eq!(
        catalog.t(&locale("fr"), "hello", &Args::new()).unwrap(),
        "Bonjour"
    );
}
