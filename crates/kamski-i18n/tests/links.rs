use kamski_i18n::{
    Locale, SiteOrigin, alternates, hreflang_alternates, localize_path, split_locale_path,
};

fn locale(tag: &str) -> Locale {
    Locale::parse(tag).unwrap()
}

#[test]
fn localize_and_split_default_unprefixed() {
    // Vectors 5.2 / 5.3.
    let locales = [locale("en"), locale("ja")];
    let default = locale("en");
    assert_eq!(
        localize_path("/articles", &locale("ja"), &default, false).unwrap(),
        "/ja/articles"
    );
    assert_eq!(
        localize_path("/articles", &default, &default, false).unwrap(),
        "/articles"
    );
    assert_eq!(
        localize_path("/articles", &default, &default, true).unwrap(),
        "/en/articles"
    );
    assert_eq!(
        split_locale_path("/ja/articles", &locales, &default, false).unwrap(),
        Some((locale("ja"), "/articles".to_string()))
    );
    assert_eq!(
        split_locale_path("/en/articles", &locales, &default, false).unwrap(),
        None
    );
    assert_eq!(
        split_locale_path("/JA/articles", &locales, &default, false).unwrap(),
        None
    );
    assert_eq!(
        split_locale_path("/en/articles", &locales, &default, true).unwrap(),
        Some((locale("en"), "/articles".to_string()))
    );
    assert_eq!(
        split_locale_path("/about", &locales, &default, false).unwrap(),
        None
    );
    assert_eq!(
        split_locale_path("/ja", &locales, &default, false).unwrap(),
        Some((locale("ja"), "/".to_string()))
    );
    assert_eq!(
        localize_path("/", &locale("ja"), &default, false).unwrap(),
        "/ja/"
    );
    // Query suffixes survive both directions.
    assert_eq!(
        localize_path("/a?x=1#top", &locale("ja"), &default, false).unwrap(),
        "/ja/a?x=1#top"
    );
    assert_eq!(
        split_locale_path("/ja/a?x=1", &locales, &default, false).unwrap(),
        Some((locale("ja"), "/a?x=1".to_string()))
    );
}

#[test]
fn malformed_paths_are_errors() {
    let locales = [locale("en"), locale("ja")];
    let default = locale("en");
    for path in ["articles", "//evil.example/x", "/a\\b", ""] {
        assert!(
            localize_path(path, &locale("ja"), &default, false).is_err(),
            "{path:?}"
        );
        assert!(
            split_locale_path(path, &locales, &default, false).is_err(),
            "{path:?}"
        );
    }
}

#[test]
fn alternates_and_hreflang() {
    let locales = [locale("en"), locale("ja")];
    let default = locale("en");
    let all = alternates("/articles", &locales, &default, false, None).unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(all[0].path, "/articles");
    assert_eq!(all[1].path, "/ja/articles");
    let only_ja = alternates(
        "/articles",
        &locales,
        &default,
        false,
        Some(&[locale("ja")]),
    )
    .unwrap();
    assert_eq!(only_ja.len(), 1);

    let site = SiteOrigin::parse("https://example.com").unwrap();
    let links =
        hreflang_alternates(&site, "/articles", &locales, &default, false, None, true).unwrap();
    assert_eq!(links[0].hreflang, "en");
    assert_eq!(links[0].href, "https://example.com/articles");
    assert_eq!(links[1].hreflang, "ja");
    assert_eq!(links[1].href, "https://example.com/ja/articles");
    assert_eq!(links[2].hreflang, "x-default");
    assert_eq!(links[2].href, "https://example.com/articles");
}

#[test]
fn site_origin_validation() {
    assert_eq!(
        SiteOrigin::parse("HTTPS://Example.COM:443/")
            .unwrap()
            .as_str(),
        "https://example.com"
    );
    assert_eq!(
        SiteOrigin::parse("http://localhost:3000").unwrap().as_str(),
        "http://localhost:3000"
    );
    for origin in [
        "example.com",
        "https://example.com/blog",
        "https://example.com/?x=1",
        "ftp://example.com",
        "https://user@example.com",
        "https://",
    ] {
        assert!(SiteOrigin::parse(origin).is_err(), "{origin:?}");
    }
    let site = SiteOrigin::parse("https://example.com").unwrap();
    assert_eq!(site.absolute_url("/x").unwrap(), "https://example.com/x");
    assert!(site.absolute_url("x").is_err());
}
