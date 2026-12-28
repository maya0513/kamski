///|
/// Conformance vectors IV-01..IV-10 from .local/spec/VECTORS.md.
fn[T] must(result : Result[T, @validation.DeclarationError]) -> T {
  match result {
    Ok(value) => value
    Err(error) => abort(error.message())
  }
}

///|
fn str(value : String) -> @json.Json {
  @json.Json::string(value)
}

///|
fn num(value : Double) -> @json.Json {
  @json.Json::number(value)
}

///|
fn sample_catalog() -> Catalog {
  must(
    catalog(
      default_locale="en",
      dictionaries=[
        (
          "en",
          [
            ("items", "{count, plural, one {# item} other {# items}}"),
            ("hello", "Hello, {name}!"),
            (
              "rank",
              "{place, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}",
            ),
            (
              "pronoun",
              "{gender, select, female {She} male {He} other {They}} arrived",
            ),
            ("price", "{amount, number, percent}"),
            ("when", "{day, date, medium}"),
            ("quoted", "'{name}' is literal, {name} is not, it''s fine"),
            (
              "nested",
              "{count, plural, offset:1 =0 {nobody} one {you and # other} other {you and # others}}",
            ),
          ],
        ),
        (
          "ja",
          [
            ("items", "{count, plural, other {# 件}}"),
            ("hello", "こんにちは、{name}！"),
            ("rank", "{place, selectordinal, other {#位}}"),
            (
              "pronoun",
              "{gender, select, female {彼女} male {彼} other {彼ら}}が来た",
            ),
            ("price", "{amount, number, percent}"),
            ("when", "{day, date, medium}"),
            ("quoted", "'{name}' は文字どおり、{name} は違う"),
            (
              "nested",
              "{count, plural, offset:1 =0 {誰もいない} other {あなたと他 # 人}}",
            ),
          ],
        ),
      ],
    ),
  )
}

///|
test "IV-01 locale parse canonicalizes and rejects und and extensions" {
  assert_eq(must(Locale::parse("JA-jp")).to_string(), "ja-JP")
  assert_eq(must(Locale::parse("zh-Hant-TW")).to_string(), "zh-Hant-TW")
  assert_eq(must(Locale::parse("DE-1996")).to_string(), "de-1996")
  assert_true(Locale::parse("und") is Err(_))
  assert_true(Locale::parse("en-US-u-ca-buddhist") is Err(_))
  assert_true(Locale::parse("x-private") is Err(_))
  assert_true(Locale::parse("en-") is Err(_))
  assert_true(Locale::parse("english") is Err(_))
  assert_eq(must(Locale::parse("ar")).direction(), RightToLeft)
  assert_eq(must(Locale::parse("ar-Latn")).direction(), LeftToRight)
  assert_eq(must(Locale::parse("ja")).direction(), LeftToRight)
}

///|
test "IV-02 fallback chain drops variant, region, script in order" {
  let chain = must(Locale::parse("zh-Hant-TW"))
    .fallback_chain()
    .map(fn(locale) { locale.to_string() })
  assert_eq(chain, ["zh-Hant-TW", "zh-Hant", "zh"])
  let chain = must(Locale::parse("de-DE-1996"))
    .fallback_chain()
    .map(fn(locale) { locale.to_string() })
  assert_eq(chain, ["de-DE-1996", "de-DE", "de"])
}

///|
test "IV-03 catalog construction lists every problem" {
  let result = catalog(
    default_locale="en",
    dictionaries=[
      ("en", [("a", "A {name}"), ("b", "B")]),
      ("ja", [("a", "A {count, number}"), ("c", "C")]),
    ],
  )
  match result {
    Ok(_) => abort("incomplete catalog must not build")
    Err(error) => {
      assert_true(error.cause.contains("missing key b"))
      assert_true(error.cause.contains("key c"))
      assert_true(error.cause.contains("placeholder"))
    }
  }
  // Duplicate declaration and missing default are construction errors.
  assert_true(
    catalog(
      default_locale="en",
      dictionaries=[("en", []), ("EN", [])],
    ) is Err(_),
  )
  assert_true(
    catalog(default_locale="en", dictionaries=[("ja", [])]) is Err(_),
  )
  // An unparseable message is a construction problem, not a runtime one.
  assert_true(
    catalog(
      default_locale="en",
      dictionaries=[("en", [("a", "{count, plural, one {x}}")])],
    ) is Err(_),
  )
}

///|
test "IV-04 regional variant partially overrides its declared ancestor" {
  let built = must(
    catalog(
      default_locale="en",
      dictionaries=[
        ("en", [("a", "A"), ("b", "B")]),
        ("ja", [("a", "あ"), ("b", "い")]),
        ("ja-JP", [("a", "あ（日本）")]),
      ],
      fallback_ancestors=[("ja-JP", "ja")],
    ),
  )
  assert_eq(must(built.format_message("ja-JP", "a")), "あ（日本）")
  assert_eq(must(built.format_message("ja-JP", "b")), "い")
  // Without the ancestor declaration the same dictionary is incomplete.
  assert_true(
    catalog(
      default_locale="en",
      dictionaries=[
        ("en", [("a", "A"), ("b", "B")]),
        ("ja", [("a", "あ"), ("b", "い")]),
        ("ja-JP", [("a", "あ（日本）")]),
      ],
    ) is Err(_),
  )
}

///|
test "IV-05 plural rendering in en and ja" {
  let built = sample_catalog()
  assert_eq(
    must(built.format_message("en", "items", args=[("count", num(1.0))])),
    "1 item",
  )
  assert_eq(
    must(built.format_message("en", "items", args=[("count", num(2.0))])),
    "2 items",
  )
  assert_eq(
    must(built.format_message("ja", "items", args=[("count", num(1.0))])),
    "1 件",
  )
  assert_eq(
    must(built.format_message("en", "items", args=[("count", num(1234.0))])),
    "1,234 items",
  )
}

///|
test "IV-06 select, selectordinal, nesting, quoting, type mismatch" {
  let built = sample_catalog()
  assert_eq(
    must(
      built.format_message("en", "pronoun", args=[("gender", str("female"))]),
    ),
    "She arrived",
  )
  assert_eq(
    must(
      built.format_message("en", "pronoun", args=[("gender", str("unknown"))]),
    ),
    "They arrived",
  )
  for (place, expected) in [
    (1.0, "1st"),
    (2.0, "2nd"),
    (3.0, "3rd"),
    (4.0, "4th"),
    (11.0, "11th"),
    (21.0, "21st"),
  ] {
    assert_eq(
      must(built.format_message("en", "rank", args=[("place", num(place))])),
      expected,
    )
  }
  // Offset: exact =0 compares the original value, # is adjusted.
  assert_eq(
    must(built.format_message("en", "nested", args=[("count", num(0.0))])),
    "nobody",
  )
  assert_eq(
    must(built.format_message("en", "nested", args=[("count", num(2.0))])),
    "you and 1 other",
  )
  assert_eq(
    must(built.format_message("en", "nested", args=[("count", num(5.0))])),
    "you and 4 others",
  )
  assert_eq(
    must(built.format_message("en", "quoted", args=[("name", str("Ren"))])),
    "{name} is literal, Ren is not, it's fine",
  )
  assert_eq(
    must(built.format_message("en", "price", args=[("amount", num(0.25))])),
    "25%",
  )
  // 2026-12-28T00:00:00Z
  assert_eq(
    must(
      built.format_message("en", "when", args=[("day", str("2026-12-28"))]),
    ),
    "Dec 28, 2026",
  )
  assert_eq(
    must(
      built.format_message("ja", "when", args=[("day", str("2026-12-28"))]),
    ),
    "2026年12月28日",
  )
  // Type mismatch and missing arguments are errors, not empty text.
  assert_true(
    built.format_message("en", "items", args=[("count", str("two"))]) is Err(_),
  )
  assert_true(built.format_message("en", "hello") is Err(_))
  assert_true(built.format_message("fr", "hello", args=[("name", str("x"))]) is Err(_))
}
