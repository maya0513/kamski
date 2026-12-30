use kamski_i18n::{Direction, Locale, negotiate, parse_accept_language};

fn locale(tag: &str) -> Locale {
    Locale::parse(tag).unwrap()
}

#[test]
fn canonicalizes_case() {
    assert_eq!(locale("JA-jp").as_str(), "ja-JP");
    assert_eq!(locale("zh-hant-tw").as_str(), "zh-Hant-TW");
    assert_eq!(locale("de-DE-1996").as_str(), "de-DE-1996");
    assert_eq!(locale("es-419").as_str(), "es-419");
    assert_eq!(locale("en").language(), "en");
    assert_eq!(locale("zh-Hant-TW").script(), Some("Hant"));
    assert_eq!(locale("zh-Hant-TW").region(), Some("TW"));
}

#[test]
fn rejects_unsupported_shapes() {
    // Vector 5.1: en_US and und are declaration errors.
    for tag in [
        "en_US",
        "und",
        "x-private",
        "en-u-ca-japanese",
        "",
        " ja",
        "ja-",
        "j",
        "english",
        "ja-JP-",
        "de-1996-1996",
        "i-klingon",
    ] {
        assert!(Locale::parse(tag).is_err(), "{tag:?} should be rejected");
    }
    let error = Locale::parse("en_US").unwrap_err().to_string();
    assert!(error.contains("hyphens"), "{error}");
}

#[test]
fn fallback_chain_drops_variant_region_script() {
    let chain: Vec<String> = locale("zh-Hant-TW")
        .fallback_chain()
        .iter()
        .map(Locale::as_str)
        .collect();
    assert_eq!(chain, ["zh-Hant-TW", "zh-Hant", "zh"]);
    let chain: Vec<String> = locale("de-DE-1996")
        .fallback_chain()
        .iter()
        .map(Locale::as_str)
        .collect();
    assert_eq!(chain, ["de-DE-1996", "de-DE", "de"]);
    assert_eq!(locale("en").parent(), None);
    assert!(locale("ja-JP").falls_back_to(&locale("ja")));
    assert!(!locale("ja").falls_back_to(&locale("ja-JP")));
}

#[test]
fn direction_by_language_and_script() {
    assert_eq!(locale("ar-EG").direction(), Direction::Rtl);
    assert_eq!(locale("he").direction(), Direction::Rtl);
    assert_eq!(locale("ja").direction(), Direction::Ltr);
    assert_eq!(locale("az-Arab").direction(), Direction::Rtl);
    assert_eq!(locale("ar-Latn").direction(), Direction::Ltr);
    assert_eq!(Direction::Rtl.as_str(), "rtl");
}

#[test]
fn serde_roundtrip_validates() {
    let json = serde_json::to_string(&locale("ja-JP")).unwrap();
    assert_eq!(json, "\"ja-JP\"");
    let back: Locale = serde_json::from_str("\"JA-jp\"").unwrap();
    assert_eq!(back, locale("ja-JP"));
    assert!(serde_json::from_str::<Locale>("\"und\"").is_err());
}

#[test]
fn accept_language_parsing_skips_garbage() {
    let ranges = parse_accept_language("ja-JP, ja;q=0.9, en;q=0.8, *;q=0.1");
    assert_eq!(ranges.len(), 4);
    assert_eq!(ranges[0].range, Some(locale("ja-JP")));
    assert_eq!(ranges[0].quality, 1.0);
    assert_eq!(ranges[3].range, None);
    let ranges = parse_accept_language("!!, en;q=2, ja;q=abc, fr;q=0.5");
    assert_eq!(ranges.len(), 1);
    assert_eq!(ranges[0].range, Some(locale("fr")));
}

#[test]
fn negotiation_lookup_and_quality() {
    let available = [locale("en"), locale("ja")];
    let default = locale("en");
    assert_eq!(negotiate(None, &available, &default), default);
    assert_eq!(
        negotiate(Some("ja-JP,ja;q=0.9"), &available, &default),
        locale("ja")
    );
    assert_eq!(
        negotiate(Some("fr, ja;q=0.5"), &available, &default),
        locale("ja")
    );
    assert_eq!(negotiate(Some("fr"), &available, &default), default);
    // Quality beats header order; header order breaks ties.
    assert_eq!(
        negotiate(Some("en;q=0.5, ja;q=0.9"), &available, &default),
        locale("ja")
    );
    assert_eq!(
        negotiate(Some("ja, en"), &available, &default),
        locale("ja")
    );
    // Ancestor range matches a regional declared locale.
    let regional = [locale("en-US"), locale("ja-JP")];
    assert_eq!(
        negotiate(Some("ja"), &regional, &locale("en-US")),
        locale("ja-JP")
    );
}

#[test]
fn negotiation_wildcard_and_exclusion() {
    let available = [locale("en"), locale("ja")];
    let default = locale("en");
    assert_eq!(negotiate(Some("*"), &available, &default), default);
    assert_eq!(
        negotiate(Some("en;q=0, *;q=0.5"), &available, &default),
        locale("ja")
    );
    assert_eq!(
        negotiate(Some("ja;q=0, en;q=0"), &available, &default),
        default,
        "default renders even when excluded"
    );
}

#[test]
fn negotiation_wildcard_with_zero_quality_matches_nothing() {
    let available = [locale("ja")];
    let default = locale("en");
    assert_eq!(negotiate(Some("*;q=0"), &available, &default), default);
}
