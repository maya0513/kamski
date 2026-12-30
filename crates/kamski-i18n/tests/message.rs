use kamski_i18n::{
    ArgValue, Args, DateTime, DefaultFormatter, Locale, Message, MessageFormat, args,
};

fn format(source: &str, locale: &str, args: Args) -> String {
    let message = Message::parse(source, MessageFormat::Icu).unwrap();
    message
        .format(&Locale::parse(locale).unwrap(), &args, &DefaultFormatter)
        .unwrap()
}

#[test]
fn simple_substitution_and_missing_value() {
    // Vector 5.4.
    assert_eq!(
        format("Hello {name}", "en", args! { name: "Maya" }),
        "Hello Maya"
    );
    let message = Message::parse("Hello {name}", MessageFormat::Icu).unwrap();
    let error = message
        .format(
            &Locale::parse("en").unwrap(),
            &Args::new(),
            &DefaultFormatter,
        )
        .unwrap_err()
        .to_string();
    assert!(error.contains("name"), "{error}");
}

#[test]
fn number_styles_en_and_ja() {
    // Vector 5.5.
    assert_eq!(
        format("{count, number}", "en-US", args! { count: 1234.5 }),
        "1,234.5"
    );
    assert_eq!(
        format("{count, number, integer}", "en-US", args! { count: 1234.6 }),
        "1,235"
    );
    assert_eq!(
        format("{count, number, percent}", "en-US", args! { count: 0.25 }),
        "25%"
    );
    assert_eq!(
        format("{count, number}", "ja-JP", args! { count: 1234.5 }),
        "1,234.5"
    );
    assert_eq!(
        format(
            "{price, number, ::currency/JPY}",
            "ja",
            args! { price: 1234 }
        ),
        "¥1,234"
    );
    assert_eq!(
        format(
            "{price, number, ::currency/USD}",
            "en",
            args! { price: 1234.5 }
        ),
        "$1,234.50"
    );
    assert_eq!(
        format("{n, number}", "en", args! { n: -1234.5678 }),
        "-1,234.568"
    );
}

#[test]
fn plural_offset_exact_and_pound() {
    // Vector 5.6.
    let source = "{count, plural, offset:1 =0 {none} =1 {you} \
                  one {you and # other} other {you and # others}}";
    assert_eq!(format(source, "en", args! { count: 0 }), "none");
    assert_eq!(format(source, "en", args! { count: 1 }), "you");
    assert_eq!(format(source, "en", args! { count: 2 }), "you and 1 other");
    assert_eq!(format(source, "en", args! { count: 4 }), "you and 3 others");
    // Japanese has only `other`.
    let ja = "{count, plural, one {# item} other {# items}}";
    assert_eq!(format(ja, "ja", args! { count: 1 }), "1 items");
    assert_eq!(format(ja, "en", args! { count: 1 }), "1 item");
}

#[test]
fn selectordinal_and_select() {
    let ordinal = "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
    for (n, expected) in [
        (1, "1st"),
        (2, "2nd"),
        (3, "3rd"),
        (4, "4th"),
        (11, "11th"),
        (21, "21st"),
        (23, "23rd"),
    ] {
        assert_eq!(format(ordinal, "en", args! { n: n }), expected);
    }
    let select = "{gender, select, female {She} male {He} other {They}} left";
    assert_eq!(format(select, "en", args! { gender: "female" }), "She left");
    assert_eq!(
        format(select, "en", args! { gender: "unknown" }),
        "They left"
    );
}

#[test]
fn nesting_and_pound_inside_select() {
    let source = "{count, plural, other {{kind, select, \
                  photo {# photos} other {# files}}}}";
    assert_eq!(
        format(source, "en", args! { count: 3, kind: "photo" }),
        "3 photos"
    );
    assert_eq!(
        format(source, "en", args! { count: 3, kind: "doc" }),
        "3 files"
    );
}

#[test]
fn apostrophe_quoting() {
    // Vector 5.7.
    assert_eq!(
        format("It''s {name}", "en", args! { name: "Maya" }),
        "It's Maya"
    );
    assert_eq!(
        format("'{name}' is literal", "en", args! { name: "Maya" }),
        "{name} is literal"
    );
    assert_eq!(format("don't stop", "en", args! {}), "don't stop");
    assert_eq!(format("a '#' b", "en", args! {}), "a # b");
}

#[test]
fn date_and_time_styles() {
    let when = DateTime::new(2027, 1, 9, 13, 5, 7).unwrap(); // a Saturday
    assert_eq!(
        format("{d, date, short}", "en-US", args! { d: when }),
        "1/9/27"
    );
    assert_eq!(
        format("{d, date, medium}", "en-US", args! { d: when }),
        "Jan 9, 2027"
    );
    assert_eq!(
        format("{d, date, long}", "en-US", args! { d: when }),
        "January 9, 2027"
    );
    assert_eq!(
        format("{d, date, full}", "en-US", args! { d: when }),
        "Saturday, January 9, 2027"
    );
    assert_eq!(
        format("{d, date, short}", "ja", args! { d: when }),
        "2027/01/09"
    );
    assert_eq!(
        format("{d, date, long}", "ja", args! { d: when }),
        "2027年1月9日"
    );
    assert_eq!(
        format("{d, date, full}", "ja", args! { d: when }),
        "2027年1月9日土曜日"
    );
    assert_eq!(
        format("{t, time, short}", "en-US", args! { t: when }),
        "1:05 PM"
    );
    assert_eq!(format("{t, time, short}", "ja", args! { t: when }), "13:05");
    // Bare date argument renders ISO (spec I-03).
    assert_eq!(
        format("{d}", "en", args! { d: when }),
        "2027-01-09T13:05:07"
    );
    assert!(DateTime::date(2027, 2, 29).is_err());
    assert!(DateTime::date(2028, 2, 29).is_ok());
}

#[test]
fn type_mismatch_is_an_error() {
    let message = Message::parse("{count, number}", MessageFormat::Icu).unwrap();
    let mut args = Args::new();
    args.insert("count".to_string(), ArgValue::Text("3".to_string()));
    let error = message
        .format(&Locale::parse("en").unwrap(), &args, &DefaultFormatter)
        .unwrap_err()
        .to_string();
    assert!(
        error.contains("count") && error.contains("Number"),
        "{error}"
    );
}

#[test]
fn parse_errors_name_the_reason() {
    // Vector 5.8.
    for (source, needle) in [
        ("Hello }", "unmatched"),
        ("{count, plural, one {x}}", "other"),
        ("{count, bogus}", "unknown format type"),
        ("{g, select, a {x} a {y} other {z}}", "duplicate"),
        ("{count, plural, one {x} one {y} other {z}}", "duplicate"),
        ("{count, plural, offset:x other {z}}", "offset"),
        ("{count, number, ::bogus}", "unknown number style"),
        ("{d, date, huge}", "unknown date style"),
        ("Hello {name", "not closed"),
        (
            "{count, plural, some {x} other {y}}",
            "unknown plural selector",
        ),
    ] {
        let error = Message::parse(source, MessageFormat::Icu)
            .unwrap_err()
            .to_string();
        assert!(error.contains(needle), "{source:?}: {error}");
    }
}

#[test]
fn simple_format_is_not_icu() {
    let message = Message::parse("Hello {name} {{ok}}", MessageFormat::Simple).unwrap();
    assert_eq!(
        message
            .format(
                &Locale::parse("en").unwrap(),
                &args! { name: "Maya" },
                &DefaultFormatter
            )
            .unwrap(),
        "Hello Maya {ok}"
    );
    assert!(Message::parse("Hello }", MessageFormat::Simple).is_err());
    assert!(Message::parse("{count, plural}", MessageFormat::Simple).is_err());
}

#[test]
fn number_format_sign_grouping_and_rounding_edges() {
    assert_eq!(format("{n, number}", "en", args! { n: 0 }), "0");
    assert_eq!(format("{n, number}", "en", args! { n: -0.0001 }), "-0");
    assert_eq!(format("{n, number}", "en", args! { n: 123 }), "123");
    assert_eq!(format("{n, number}", "en", args! { n: 123456 }), "123,456");
    assert_eq!(
        format("{price, number, ::currency/USD}", "en", args! { price: 0 }),
        "$0.00"
    );
    assert_eq!(
        format(
            "{price, number, ::currency/USD}",
            "en",
            args! { price: 0.125 }
        ),
        "$0.13"
    );
    assert_eq!(
        format(
            "{price, number, ::currency/USD}",
            "en",
            args! { price: -0.0 }
        ),
        "-$0.00"
    );
}

#[test]
fn ordinal_categories_at_the_hundreds_boundary() {
    let ordinal = "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
    for (n, expected) in [
        (111, "111th"),
        (112, "112th"),
        (113, "113th"),
        (121, "121st"),
    ] {
        assert_eq!(format(ordinal, "en", args! { n: n }), expected);
    }
    assert_eq!(format(ordinal, "en", args! { n: 1.5 }), "1.5th");
}
