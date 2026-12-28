use kamski_i18n::{Locale, dictionary};

dictionary! {
    pub Messages;
    default: en;
    messages {
        hello(name: Text) {
            en: "Hello {name}",
            ja: "こんにちは {name}",
        }
        items(count: Integer) {
            en: "{count, plural, one {# item} other {# items}}",
            ja: "{count} 件",
        }
        nav_home as "nav.home"() {
            en: "Home",
            ja: "ホーム",
        }
    }
}

dictionary! {
    pub Regional;
    default: en;
    messages {
        hello(name: Text) {
            en: "Hello {name}",
            ja_JP: "こんにちは {name}",
        }
    }
}

#[test]
fn typed_accessors() {
    let messages = Messages::new().unwrap();
    let en = Locale::parse("en").unwrap();
    let ja = Locale::parse("ja").unwrap();
    assert_eq!(messages.hello(&en, "Maya").unwrap(), "Hello Maya");
    assert_eq!(messages.hello(&ja, "Maya").unwrap(), "こんにちは Maya");
    assert_eq!(messages.items(&en, 1).unwrap(), "1 item");
    assert_eq!(messages.items(&en, 3).unwrap(), "3 items");
    assert_eq!(messages.items(&ja, 3).unwrap(), "3 件");
    assert_eq!(messages.nav_home(&ja).unwrap(), "ホーム");
    assert_eq!(messages.catalog().locales().len(), 2);

    let regional = Regional::new().unwrap();
    assert_eq!(
        regional
            .hello(&Locale::parse("ja-JP").unwrap(), "Maya")
            .unwrap(),
        "こんにちは Maya"
    );
}
