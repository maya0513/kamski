///|
/// Conformance vectors VV-01..VV-39 from .local/spec/VECTORS.md.
fn must(result : Result[Schema, DeclarationError]) -> Schema {
  match result {
    Ok(schema) => schema
    Err(e) => abort(e.message())
  }
}

///|
fn codes(result : Result[@json.Json, Array[Issue]]) -> Array[String] {
  match result {
    Ok(_) => []
    Err(issues) => issues.map(fn(issue) { issue.code })
  }
}

///|
fn ok_value(result : Result[@json.Json, Array[Issue]]) -> @json.Json {
  match result {
    Ok(value) => value
    Err(issues) =>
      abort("expected ok, got " + issues.map(fn(i) { i.code }).join(","))
  }
}

///|
fn file_value(name : String, mime : String, size : Double) -> @json.Json {
  json_object([
    ("name", @json.Json::string(name)),
    ("type", @json.Json::string(mime)),
    ("size", @json.Json::number(size)),
    ("bytes", @json.Json::string("payload")),
  ])
}

///|
test "VV-01..09 file schema" {
  let by_size = must(file_schema(max_size=10L))
  let passed = ok_value(by_size.validate(file_value("a.txt", "text/plain", 10)))
  assert_eq(json_field(passed, "bytes"), Some(@json.Json::string("payload")))
  let too_large = by_size.validate(file_value("a.txt", "text/plain", 11))
  assert_eq(codes(too_large), ["file_too_large"])
  match too_large {
    Err(issues) => {
      assert_eq(issues[0].params[0].0, "field")
      assert_eq(issues[0].params[0].1, @json.Json::string("value"))
      assert_eq(issues[0].params[1].1, @json.Json::number(10))
    }
    Ok(_) => abort("expected issue")
  }
  let typed = must(file_schema(types=["text/plain", "image/png"]))
  assert_eq(
    codes(typed.validate(file_value("a", "text/plain; charset=utf-8", 1))),
    [],
  )
  assert_eq(codes(typed.validate(file_value("a", " Text/Plain ", 1))), [])
  let wrong = typed.validate(file_value("a", "image/jpeg", 1))
  assert_eq(codes(wrong), ["invalid_file_type"])
  match wrong {
    Err(issues) => {
      assert_true(issues[0].message.contains("text/plain"))
      assert_true(issues[0].message.contains("image/png"))
    }
    Ok(_) => abort("expected issue")
  }
  let normalized = must(
    file_schema(types=[" Text/Plain; charset=utf-8 ", "text/plain"]),
  )
  assert_eq(
    json_field(normalized.description().unwrap(), "types"),
    Some(@json.Json::array([@json.Json::string("text/plain")])),
  )
  let any_file = must(file_schema())
  let bad_shapes : Array[@json.Json] = [
    @json.Json::null(),
    @json.Json::string("a.txt"),
    json_object([
      ("name", @json.Json::number(1)),
      ("type", @json.Json::string("text/plain")),
      ("size", @json.Json::number(1)),
    ]),
    json_object([
      ("name", @json.Json::string("a")),
      ("size", @json.Json::number(1)),
    ]),
    file_value("a", "text/plain", -1),
    file_value("a", "text/plain", 1.5),
    json_object([
      ("name", @json.Json::string("a")),
      ("type", @json.Json::string("text/plain")),
      ("size", @json.Json::string("1")),
    ]),
  ]
  for shape in bad_shapes {
    assert_eq(codes(any_file.validate(shape)), ["not_a_file"])
  }
  let both = must(file_schema(max_size=1L, types=["text/plain"]))
  assert_eq(codes(both.validate(file_value("a", "image/jpeg", 2))), [
    "file_too_large", "invalid_file_type",
  ])
  for bad_types in [[], ["plain"], ["text/"], ["image/*"]] {
    assert_true(file_schema(types=bad_types) is Err(_))
  }
  match file_schema(types=["image/*"]) {
    Err(e) => assert_true(e.message().contains("image/*"))
    Ok(_) => abort("expected declaration error")
  }
}

///|
test "VV-10/38 constraint applicability and contradictions" {
  let text = must(string_schema())
  let base : Constraints = Default::default()
  let with_size : Constraints = { ..base, max_size: Some(10L), }
  assert_true(text.constrain(with_size) is Err(_))
  let with_types : Constraints = { ..base, types: Some(["text/plain"]), }
  assert_true(text.constrain(with_types) is Err(_))
  assert_true(number_schema(min=5, max=1) is Err(_))
  assert_true(number_schema(min=1.0 / 0.0) is Err(_))
  assert_true(string_schema(min_length=3, max_length=2) is Err(_))
  assert_true(string_schema(pattern="[") is Err(_))
  assert_true(array_schema(text, min_items=2, max_items=1) is Err(_))
}

///|
test "VV-11..15 descriptions" {
  assert_eq(
    email_schema().description().unwrap().stringify(),
    "{\"kind\":\"string\",\"format\":\"email\",\"maxLength\":254}",
  )
  assert_eq(
    date_schema().description().unwrap().stringify(),
    "{\"kind\":\"string\",\"format\":\"date\",\"maxLength\":10}",
  )
  let bounded = must(number_schema(min=1, max=5, int=true))
  assert_eq(
    bounded.description().unwrap(),
    json_object([
      ("kind", @json.Json::string("number")),
      ("int", @json.Json::boolean(true)),
      ("min", @json.Json::number(1)),
      ("max", @json.Json::number(5)),
    ]),
  )
  assert_eq(
    must(number_schema()).description().unwrap().stringify(),
    "{\"kind\":\"number\"}",
  )
  let obj = must(
    object_schema([
      ("a", must(string_schema())),
      ("b", optional_schema(must(number_schema()))),
    ]),
  )
  let fields = json_field(obj.description().unwrap(), "fields").unwrap()
  match fields {
    @json.Json::Array(items) => {
      assert_eq(json_field(items[0], "name"), Some(@json.Json::string("a")))
      assert_eq(json_field(items[1], "name"), Some(@json.Json::string("b")))
      assert_eq(
        json_field(items[1], "schema"),
        Some(
          json_object([
            ("kind", @json.Json::string("optional")),
            ("inner", json_object([("kind", @json.Json::string("number"))])),
          ]),
        ),
      )
    }
    _ => abort("fields must be an array")
  }
  let hidden = undescribed_schema(must(string_schema()))
  let composites = [
    optional_schema(hidden),
    must(array_schema(hidden)),
    must(object_schema([("x", hidden)])),
    must(union_schema([hidden, must(number_schema())])),
  ]
  for composite in composites {
    assert_eq(composite.description(), None)
    assert_eq(composite.json_schema(), None)
  }
  assert_eq(codes(composites[0].validate(@json.Json::string("ok"))), [])
}

///|
test "VV-16..18 message catalog" {
  assert_eq(
    validation_message("required", [("field", @json.Json::string("name"))]),
    Some("name is required"),
  )
  assert_eq(validation_message("required", []), Some("{field} is required"))
  assert_eq(validation_message("no_such_code", []), None)
  assert_eq(issue_codes().length(), 30)
  for code in issue_codes() {
    let template = message_template(code).unwrap()
    assert_false(template.has_suffix("."))
  }
  assert_eq(
    validation_message("invalid_file_type", [
      ("field", @json.Json::string("avatar")),
      (
        "types",
        @json.Json::array([
          @json.Json::string("text/plain"),
          @json.Json::string("image/png"),
        ]),
      ),
      ("extra", @json.Json::number(1)),
    ]),
    Some("avatar must be a file of one of these types: text/plain, image/png"),
  )
}

///|
fn single_issue(result : Result[@json.Json, Array[Issue]]) -> Issue raise {
  match result {
    Err(issues) => {
      assert_eq(issues.length(), 1)
      issues[0]
    }
    Ok(_) => abort("expected one issue")
  }
}

///|
test "array, pattern, and reference issue messages and params" {
  let text = must(string_schema())
  let short = single_issue(
    must(array_schema(text, min_items=2)).validate(
      @json.Json::array([@json.Json::string("x")]),
    ),
  )
  assert_eq(short.code, "array_too_short")
  assert_eq(short.message, "value must contain at least 2 items")
  assert_eq(short.params, [
    ("field", @json.Json::string("value")),
    ("minLength", @json.Json::number(2)),
  ])
  let long = single_issue(
    must(array_schema(text, max_items=1)).validate(
      @json.Json::array([@json.Json::string("x"), @json.Json::string("y")]),
    ),
  )
  assert_eq(long.code, "array_too_long")
  assert_eq(long.message, "value must contain at most 1 items")
  assert_eq(long.params, [
    ("field", @json.Json::string("value")),
    ("maxLength", @json.Json::number(1)),
  ])
  let patterned = single_issue(
    must(string_schema(pattern="^a")).validate(@json.Json::string("bca")),
  )
  assert_eq(patterned.code, "pattern_mismatch")
  assert_eq(patterned.message, "value does not match the required format")
  assert_eq(patterned.params, [("field", @json.Json::string("value"))])
  let reference = single_issue(
    must(reference_schema("halls")).validate(@json.Json::number(1)),
  )
  assert_eq(reference.code, "not_a_reference")
  assert_eq(
    reference.message,
    "value must be the id of an entry in the halls collection",
  )
  assert_eq(reference.params, [
    ("field", @json.Json::string("value")),
    ("collection", @json.Json::string("halls")),
  ])
}
