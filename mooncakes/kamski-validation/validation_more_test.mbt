///|
/// Conformance vectors VV-19..VV-39 (continued).
test "VV-19..21 email" {
  let email = email_schema()
  let local64 = String::make(64, 'a') + "@example.com"
  let label63 = "ren@" + String::make(63, 'a') + ".com"
  for
    good in [
      "Ren+shop@Corner-Shop.Example", "れん@例え.テスト", local64, label63,
    ] {
    assert_eq(
      ok_value(email.validate(@json.Json::string(good))),
      @json.Json::string(good),
    )
  }
  let local65 = String::make(65, 'a') + "@example.com"
  let label64 = "ren@" + String::make(64, 'a') + ".com"
  for
    bad in [
      "ren@example", "ren@example.c", "ren@-example.com", "\"ren\"@example.com",
      "ren@[127.0.0.1]", local65, label64, " ren@example.com", "ren@example.com ",
      "ren..x@example.com", ".ren@example.com", "ren@example..com", "ren@exam_ple.com",
      "ren@example.c0m",
    ] {
    assert_eq(codes(email.validate(@json.Json::string(bad))), ["invalid_email"])
  }
  // 64 + 1 + 63 + 1 + 63 + 1 + 61 = 254 scalars exactly.
  let longest = String::make(64, 'a') +
    "@" +
    String::make(63, 'b') +
    "." +
    String::make(63, 'c') +
    "." +
    String::make(61, 'd')
  assert_eq(scalar_length(longest), 254)
  assert_eq(codes(email.validate(@json.Json::string(longest))), [])
  assert_eq(codes(email.validate(@json.Json::string(longest + "d"))), [
    "invalid_email",
  ])
}

///|
test "VV-22/23 date" {
  let date = date_schema()
  for good in ["2024-02-29", "2000-02-29", "0001-01-01", "9999-12-31"] {
    assert_eq(codes(date.validate(@json.Json::string(good))), [])
  }
  for
    bad in [
      "1900-02-29", "0000-01-01", "2027-04-31", "2027-1-09", "2027-01-09T00:00:00Z",
      "2027-00-10", "2027-01-00", "2027-02-29",
    ] {
    assert_eq(codes(date.validate(@json.Json::string(bad))), ["invalid_date"])
  }
}

///|
test "VV-24..28 coerce" {
  let number = must(coerce_number_schema())
  assert_eq(
    ok_value(number.validate(@json.Json::string(" 2.5 "))),
    @json.Json::number(2.5),
  )
  for bad in ["", " ", "Infinity", "-Infinity", "NaN", "1_000", "0x10"] {
    assert_eq(codes(number.validate(@json.Json::string(bad))), ["not_a_number"])
  }
  assert_eq(codes(number.validate(@json.Json::number(2))), ["not_a_string"])
  let boolean = coerce_boolean_schema()
  assert_eq(
    ok_value(boolean.validate(@json.Json::string("on"))),
    @json.Json::boolean(true),
  )
  assert_eq(
    ok_value(boolean.validate(@json.Json::string(" off "))),
    @json.Json::boolean(false),
  )
  for bad in ["TRUE", "1", "0", "yes", ""] {
    assert_eq(codes(boolean.validate(@json.Json::string(bad))), [
      "not_a_boolean",
    ])
  }
  assert_eq(codes(boolean.validate(@json.Json::boolean(true))), ["not_a_string"])
}

///|
test "VV-29 __proto__ is an ordinary key" {
  let obj = must(
    object_schema([
      ("__proto__", must(string_schema())),
      ("constructor", must(number_schema())),
    ]),
  )
  let input = json_object([
    ("__proto__", @json.Json::string("kept")),
    ("constructor", @json.Json::number(1)),
  ])
  let validated = ok_value(obj.validate(input))
  assert_true(validated.stringify().contains("\"__proto__\":\"kept\""))
  let fields = json_field(obj.description().unwrap(), "fields").unwrap()
  match fields {
    @json.Json::Array(items) =>
      assert_eq(
        json_field(items[0], "name"),
        Some(@json.Json::string("__proto__")),
      )
    _ => abort("fields must be an array")
  }
}

///|
test "VV-30 declaration snapshot" {
  let branches = [must(string_schema())]
  let union = must(union_schema(branches))
  branches.push(must(number_schema()))
  assert_eq(codes(union.validate(@json.Json::number(1))), ["no_union_match"])
  let types = ["text/plain"]
  let file = must(file_schema(types~))
  types[0] = "image/png"
  assert_eq(codes(file.validate(file_value("a", "text/plain", 1))), [])
  let described = must(object_schema([("a", must(string_schema()))]))
  let description = described.description().unwrap()
  match description {
    @json.Json::Object(fields) => fields["kind"] = @json.Json::string("x")
    _ => abort("description must be an object")
  }
  assert_eq(
    json_field(described.description().unwrap(), "kind"),
    Some(@json.Json::string("object")),
  )
}

///|
test "VV-31..39 core validation behavior" {
  let obj = must(
    object_schema([
      ("a", must(string_schema())),
      ("b", optional_schema(must(number_schema()))),
    ]),
  )
  let validated = ok_value(
    obj.validate(
      json_object([
        ("a", @json.Json::string("x")),
        ("unknown", @json.Json::number(9)),
      ]),
    ),
  )
  assert_eq(json_field(validated, "unknown"), None)
  assert_eq(json_field(validated, "b"), None)
  let array = must(array_schema(must(number_schema())))
  let bad_items = array.validate(
    @json.Json::array([
      @json.Json::number(1),
      @json.Json::string("x"),
      @json.Json::string("y"),
    ]),
  )
  assert_eq(codes(bad_items), ["not_a_number", "not_a_number"])
  match bad_items {
    Err(issues) => {
      assert_eq(issues[0].path, [Index(1)])
      assert_eq(issues[1].path, [Index(2)])
    }
    Ok(_) => abort("expected issues")
  }
  assert_eq(codes(must(string_schema()).validate(@json.Json::number(1))), [
    "not_a_string",
  ])
  assert_eq(codes(must(number_schema()).validate(@json.Json::string("1"))), [
    "not_a_number",
  ])
  assert_eq(codes(boolean_schema().validate(@json.Json::string("true"))), [
    "not_a_boolean",
  ])
  let bounded_number = must(number_schema(min=1, max=5))
  assert_eq(codes(bounded_number.validate(@json.Json::number(1))), [])
  assert_eq(codes(bounded_number.validate(@json.Json::number(5))), [])
  let bounded_string = must(string_schema(min_length=2, max_length=3))
  assert_eq(codes(bounded_string.validate(@json.Json::string("ab"))), [])
  assert_eq(codes(bounded_string.validate(@json.Json::string("abc"))), [])
  // Three scalars, one of them a surrogate pair in UTF-16.
  let three_scalars = "a𐀀b"
  assert_eq(scalar_length(three_scalars), 3)
  assert_eq(
    codes(
      must(string_schema(max_length=3)).validate(
        @json.Json::string(three_scalars),
      ),
    ),
    [],
  )
  let patterned = must(string_schema(pattern="^a"))
  assert_eq(codes(patterned.validate(@json.Json::string("abc"))), [])
  assert_eq(codes(patterned.validate(@json.Json::string("bca"))), [
    "pattern_mismatch",
  ])
  assert_eq(codes(patterned.validate(@json.Json::string("abc"))), [])
  let many : Array[@json.Json] = []
  for _ in 0..<150 {
    many.push(@json.Json::string("x"))
  }
  match array.validate(@json.Json::array(many)) {
    Err(issues) => assert_eq(issues.length(), 100)
    Ok(_) => abort("expected issues")
  }
  assert_true(
    object_schema([("a", must(string_schema())), ("a", must(number_schema()))])
    is Err(_),
  )
  assert_true(union_schema([]) is Err(_))
}

///|
test "boundary values are accepted exactly at the bound" {
  let literal = literal_schema(@json.Json::string("fixed"))
  assert_eq(codes(literal.validate(@json.Json::string("fixed"))), [])
  assert_eq(codes(literal.validate(@json.Json::string("other"))), [
    "not_a_literal",
  ])
  let integer = must(number_schema(int=true))
  assert_eq(codes(integer.validate(@json.Json::number(3))), [])
  assert_eq(codes(integer.validate(@json.Json::number(3.5))), [
    "not_an_integer",
  ])
  let any_file = must(file_schema())
  assert_eq(codes(any_file.validate(file_value("a", "text/plain", 0))), [])
  let typed = must(file_schema(types=["text/plain"]))
  assert_eq(codes(typed.validate(file_value("a", "not-a-mime", 1))), [
    "invalid_file_type",
  ])
  let text = must(string_schema())
  let bounded = must(array_schema(text, min_items=2, max_items=2))
  let two = @json.Json::array([@json.Json::string("x"), @json.Json::string("y")])
  assert_eq(codes(bounded.validate(two)), [])
  let reference = must(reference_schema("halls"))
  assert_eq(codes(reference.validate(@json.Json::string("hall-1"))), [])
  assert_eq(codes(reference.validate(@json.Json::string(""))), [
    "not_a_reference",
  ])
  let noisy = custom_schema(fn(_) {
    let issues : Array[Issue] = []
    for _ in 0..<150 {
      issues.push({
        path: [],
        code: "custom",
        message: "custom issue",
        params: [],
      })
    }
    Err(issues)
  })
  match noisy.validate(@json.Json::null()) {
    Err(issues) => assert_eq(issues.length(), 100)
    Ok(_) => abort("expected issues")
  }
}
