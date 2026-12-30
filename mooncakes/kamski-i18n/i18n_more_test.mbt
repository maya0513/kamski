///|
test "IV-07 unsupported locale needs a declared formatter" {
  assert_true(
    catalog(default_locale="en", dictionaries=[
      ("en", [("a", "A")]),
      ("fr", [("a", "Un")]),
    ])
    is Err(_),
  )
  let french = must(
    formatter(
      locales=["fr"],
      number=fn(_, value, _) { Ok("\{value}") },
      date=fn(_, _, _) { Ok("date") },
      time=fn(_, _, _) { Ok("heure") },
      plural_category=fn(_, value, _) {
        if value == 0.0 || value == 1.0 {
          "one"
        } else {
          "other"
        }
      },
    ),
  )
  let built = must(
    catalog(
      default_locale="en",
      dictionaries=[
        ("en", [("a", "{count, plural, one {#} other {#}}")]),
        ("fr", [("a", "{count, plural, one {#} other {#}}")]),
      ],
      formatters=[french],
    ),
  )
  assert_eq(
    must(built.format_message("fr", "a", args=[("count", num(0.0))])),
    "0",
  )
}

///|
test "IV-08 negotiation: q order, q=0 exclusion, wildcard, bad entries" {
  let built = sample_catalog()
  assert_eq(built.negotiate(Some("ja;q=0.9,en;q=0.8")).to_string(), "ja")
  assert_eq(built.negotiate(Some("en;q=0, ja;q=0.5")).to_string(), "ja")
  // Wildcard picks the default unless the default is excluded.
  assert_eq(built.negotiate(Some("*")).to_string(), "en")
  assert_eq(built.negotiate(Some("en;q=0, *;q=0.5")).to_string(), "ja")
  // Invalid entries are skipped, valid ones still negotiate.
  assert_eq(
    built.negotiate(Some("!!bad, fr;q=2, ja-JP;q=0.7")).to_string(),
    "ja",
  )
  // Nothing matches: the default renders, even when excluded.
  assert_eq(built.negotiate(Some("fr")).to_string(), "en")
  assert_eq(built.negotiate(Some("en;q=0, ja;q=0")).to_string(), "en")
  assert_eq(built.negotiate(None).to_string(), "en")
  // An ancestor range matches a declared descendant.
  let regional = must(
    catalog(default_locale="en", dictionaries=[
      ("en", [("a", "A")]),
      ("ja-JP", [("a", "あ")]),
    ]),
  )
  assert_eq(regional.negotiate(Some("ja")).to_string(), "ja-JP")
}

///|
test "IV-09 localized paths keep suffixes and split canonical prefixes only" {
  let paths = localized_paths(sample_catalog())
  assert_eq(must(paths.localize("/about", "en")), "/about")
  assert_eq(must(paths.localize("/about", "ja")), "/ja/about")
  assert_eq(must(paths.localize("/about?x=1#top", "ja")), "/ja/about?x=1#top")
  assert_eq(must(paths.localize("/", "ja")), "/ja/")
  let (locale, rest) = must(paths.split("/ja/about?x=1"))
  assert_eq(locale.map(fn(l) { l.to_string() }), Some("ja"))
  assert_eq(rest, "/about?x=1")
  // Case-different segment is not a prefix.
  let (locale, rest) = must(paths.split("/JA/about"))
  assert_eq(locale, None)
  assert_eq(rest, "/JA/about")
  // The unprefixed default locale does not split either.
  let (locale, _) = must(paths.split("/en/about"))
  assert_eq(locale, None)
  assert_true(paths.localize("about", "ja") is Err(_))
  assert_true(paths.localize("/about", "fr") is Err(_))
}

///|
test "IV-10 hreflang alternates are absolute with x-default" {
  let paths = localized_paths(sample_catalog())
  let site = must(@core.SiteOrigin::parse("https://example.com"))
  let alternates = must(paths.hreflang_alternates(site, "/about"))
  assert_eq(alternates, [
    ("en", "https://example.com/about"),
    ("ja", "https://example.com/ja/about"),
    ("x-default", "https://example.com/about"),
  ])
  let restricted = must(
    paths.hreflang_alternates(site, "/about", available=Some(["ja"])),
  )
  assert_eq(restricted.length(), 2)
  assert_true(
    paths.hreflang_alternates(site, "/about", available=Some(["fr"])) is Err(_),
  )
}

///|
test "simple format is not read as ICU, accessors generate typed code" {
  let built = must(
    catalog(
      default_locale="en",
      dictionaries=[
        ("en", [("a", "Hi {name}, {count, plural, other {#}} stays literal")]),
      ],
      format=SimpleFormat,
    ),
  )
  assert_eq(
    must(built.format_message("en", "a", args=[("name", str("Ren"))])),
    "Hi Ren, {count, plural, other {#}} stays literal",
  )
  let generated = must(
    generate_accessors(sample_catalog(), [
      ("items", "items"),
      ("hello", "hello"),
    ]),
  )
  assert_true(generated.contains("pub fn items(count : Double)"))
  assert_true(generated.contains("pub fn hello(name : String)"))
  assert_true(
    generate_accessors(sample_catalog(), [("nope", "missing_key")]) is Err(_),
  )
  // Validation messages override by issue code (V-03).
  let with_override = must(
    catalog(default_locale="en", dictionaries=[
      ("en", [("required", "{field} is needed")]),
      ("ja", [("required", "{field} が必要です")]),
    ]),
  )
  assert_eq(
    must(
      localized_validation_message(with_override, "ja", "required", params=[
        ("field", str("name")),
      ]),
    ),
    Some("name が必要です"),
  )
  assert_eq(
    must(localized_validation_message(with_override, "ja", "unknown_code")),
    None,
  )
}

///|
test "builtin number, plural, date, and time boundaries" {
  let messages = [
    ("decimal", "{value, number, decimal}"),
    (
      "rank", "{value, selectordinal, one {one} two {two} few {few} other {other}}",
    ),
    ("items", "{value, plural, one {one} other {other}}"),
    ("day", "{value, date, short}"),
    ("clock", "{value, time, short}"),
    ("clock_seconds", "{value, time, medium}"),
  ]
  let built = must(
    catalog(default_locale="en", dictionaries=[
      ("en", messages),
      ("ja", messages),
    ]),
  )
  let render = fn(locale, key, value) {
    must(built.format_message(locale, key, args=[("value", num(value))]))
  }
  assert_eq(render("en", "decimal", 0.0), "0")
  assert_eq(render("en", "decimal", 1.5), "1.5")
  assert_eq(render("en", "decimal", -1234.5), "-1,234.5")
  assert_eq(render("en", "decimal", 1234567.0), "1,234,567")
  assert_eq(render("en", "items", 1.0), "one")
  assert_eq(render("en", "items", 2.0), "other")
  assert_eq(render("ja", "items", 1.0), "other")
  for
    (value, expected) in [
      (1.0, "one"),
      (2.0, "two"),
      (3.0, "few"),
      (4.0, "other"),
      (11.0, "other"),
      (12.0, "other"),
      (13.0, "other"),
      (21.0, "one"),
      (22.0, "two"),
      (23.0, "few"),
      (111.0, "other"),
      (121.0, "one"),
      (1.5, "other"),
      (-1.0, "other"),
    ] {
    assert_eq(render("en", "rank", value), expected)
  }
  let month_days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  let mut year = 2023
  let mut month = 1
  let mut day = 1
  let base = 1672531200000.0
  for offset in 0..<1100 {
    let ms = base + offset.to_double() * 86400000.0
    assert_eq(render("en", "day", ms), "\{month}/\{day}/\{year}")
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
    let limit = if month == 2 && leap { 29 } else { month_days[month - 1] }
    day += 1
    if day > limit {
      day = 1
      month += 1
      if month > 12 {
        month = 1
        year += 1
      }
    }
  }
  let october_tenth = base + 282.0 * 86400000.0
  assert_eq(render("ja", "day", october_tenth), "2023/10/10")
  assert_eq(render("en", "clock", base), "12:00 AM")
  assert_eq(render("en", "clock", base + 11.0 * 3600000.0), "11:00 AM")
  assert_eq(render("en", "clock", base + 12.0 * 3600000.0), "12:00 PM")
  assert_eq(render("en", "clock", base + 13.0 * 3600000.0), "1:00 PM")
  assert_eq(
    render("ja", "clock_seconds", base + 10.0 * 3600000.0 + 610000.0),
    "10:10:10",
  )
  let french = must(
    formatter(
      locales=["fr"],
      number=fn(_, value, _) { Ok("\{value}") },
      date=fn(_, _, _) { Ok("date") },
      time=fn(_, _, _) { Ok("heure") },
      plural_category=fn(_, _, _) { "other" },
    ),
  )
  assert_true(
    catalog(
      default_locale="en",
      dictionaries=[("en", [("a", "A")]), ("fr-CA", [("a", "Un")])],
      formatters=[french],
    )
    is Ok(_),
  )
}

///|
test "accept-language q parsing and stable q order" {
  assert_eq(parse_accept_language("ja;q=1").length(), 1)
  assert_eq(parse_accept_language("ja;q=1")[0].quality, 1.0)
  assert_eq(parse_accept_language("ja;q=0")[0].quality, 0.0)
  assert_eq(parse_accept_language("ja;q=2").length(), 0)
  assert_eq(parse_accept_language("ja;q=-0.5").length(), 0)
  assert_eq(parse_accept_language("ja;q=abc").length(), 0)
  assert_eq(parse_accept_language("ja;").length(), 0)
  let built = sample_catalog()
  assert_eq(built.negotiate(Some("en;q=0.8,ja;q=0.9")).to_string(), "ja")
  assert_eq(built.negotiate(Some("ja;q=0.5,en;q=0.5")).to_string(), "ja")
  assert_eq(built.negotiate(Some("en;q=0.5,ja;q=0.5")).to_string(), "en")
}
