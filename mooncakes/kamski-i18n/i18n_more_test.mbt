///|
test "IV-07 unsupported locale needs a declared formatter" {
  assert_true(
    catalog(
      default_locale="en",
      dictionaries=[("en", [("a", "A")]), ("fr", [("a", "Un")])],
    ) is Err(_),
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
  assert_eq(
    built.negotiate(Some("ja;q=0.9,en;q=0.8")).to_string(),
    "ja",
  )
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
    catalog(
      default_locale="en",
      dictionaries=[("en", [("a", "A")]), ("ja-JP", [("a", "あ")])],
    ),
  )
  assert_eq(regional.negotiate(Some("ja")).to_string(), "ja-JP")
}

///|
test "IV-09 localized paths keep suffixes and split canonical prefixes only" {
  let paths = localized_paths(sample_catalog())
  assert_eq(must(paths.localize("/about", "en")), "/about")
  assert_eq(must(paths.localize("/about", "ja")), "/ja/about")
  assert_eq(
    must(paths.localize("/about?x=1#top", "ja")),
    "/ja/about?x=1#top",
  )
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
  assert_eq(
    alternates,
    [
      ("en", "https://example.com/about"),
      ("ja", "https://example.com/ja/about"),
      ("x-default", "https://example.com/about"),
    ],
  )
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
    generate_accessors(sample_catalog(), [("items", "items"), ("hello", "hello")]),
  )
  assert_true(generated.contains("pub fn items(count : Double)"))
  assert_true(generated.contains("pub fn hello(name : String)"))
  assert_true(
    generate_accessors(sample_catalog(), [("nope", "missing_key")]) is Err(_),
  )
  // Validation messages override by issue code (V-03).
  let with_override = must(
    catalog(
      default_locale="en",
      dictionaries=[
        ("en", [("required", "{field} is needed")]),
        ("ja", [("required", "{field} が必要です")]),
      ],
    ),
  )
  assert_eq(
    must(
      localized_validation_message(
        with_override, "ja", "required", params=[("field", str("name"))],
      ),
    ),
    Some("name が必要です"),
  )
  assert_eq(
    must(localized_validation_message(with_override, "ja", "unknown_code")),
    None,
  )
}
