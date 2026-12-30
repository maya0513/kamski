///|
/// Conformance vectors CV-01..CV-18 from .local/spec/VECTORS.md,
/// plus site-origin checks from B-34.
fn must_pattern(pattern : String) -> RoutePattern {
  match RoutePattern::parse(pattern) {
    Ok(parsed) => parsed
    Err(e) => abort(e.message())
  }
}

///|
test "CV-01..05 route matching and decoding" {
  let users = must_pattern("/users/[id]")
  let matched = users.match_path("/users/42/").unwrap()
  assert_eq(matched.get("id"), Some("42"))
  assert_eq(users.match_path("/users//42").unwrap().get("id"), Some("42"))
  let files = must_pattern("/files/[...path]")
  assert_eq(
    files.match_path("/files/a%2Fb/c").unwrap().get_rest("path"),
    Some(["a/b", "c"]),
  )
  assert_eq(files.match_path("/files").unwrap().get_rest("path"), Some([]))
  assert_eq(users.match_path("/users/%zz").unwrap().get("id"), Some("%zz"))
  assert_eq(users.match_path("/users/42%").unwrap().get("id"), Some("42%"))
  // Invalid UTF-8 escape stays raw.
  assert_eq(users.match_path("/users/%ff").unwrap().get("id"), Some("%ff"))
  assert_eq(users.match_path("/users/%01"), None)
  assert_eq(files.match_path("/files/%01"), None)
  assert_true(RoutePattern::parse("/users/[id]/[id]") is Err(_))
  assert_true(RoutePattern::parse("/users/[]") is Err(_))
  assert_true(RoutePattern::parse("/[...rest]/tail") is Err(_))
  assert_true(RoutePattern::parse("users/[id]") is Err(_))
  assert_true(RoutePattern::parse("/users//[id]") is Err(_))
}

///|
test "CV-06/07 specificity" {
  let router : Router[String] = Router::new()
  router.add(must_pattern("/a/[x]"), "param")
  router.add(must_pattern("/a/b"), "static")
  assert_eq(router.match_path("/a/b").unwrap().0, "static")
  assert_eq(router.match_path("/a/c").unwrap().0, "param")
  let exact : Router[String] = Router::new()
  exact.add(must_pattern("/a/[...r]"), "rest")
  exact.add(must_pattern("/a"), "exact")
  assert_eq(exact.match_path("/a").unwrap().0, "exact")
  assert_eq(exact.match_path("/a/b").unwrap().0, "rest")
  // Ties keep registration order.
  let tied : Router[String] = Router::new()
  tied.add(must_pattern("/a/[x]"), "first")
  tied.add(must_pattern("/a/[y]"), "second")
  assert_eq(tied.match_path("/a/b").unwrap().0, "first")
}

///|
test "CV-08..10 query reading" {
  let scalar = match
    @validation.object_schema([
      (
        "a",
        match @validation.string_schema() {
          Ok(s) => s
          Err(e) => abort(e.message())
        },
      ),
    ]) {
    Ok(s) => s
    Err(e) => abort(e.message())
  }
  assert_eq(
    @validation.json_field(parse_query("a=1&a=2", Some(scalar)), "a"),
    Some(@json.Json::string("1")),
  )
  let array_field = match
    @validation.array_schema(
      match @validation.string_schema() {
        Ok(s) => s
        Err(e) => abort(e.message())
      },
    ) {
    Ok(s) => s
    Err(e) => abort(e.message())
  }
  let array_schema = match @validation.object_schema([("a", array_field)]) {
    Ok(s) => s
    Err(e) => abort(e.message())
  }
  assert_eq(
    @validation.json_field(parse_query("a=1&a=2", Some(array_schema)), "a"),
    Some(@json.Json::array([@json.Json::string("1"), @json.Json::string("2")])),
  )
  assert_eq(
    @validation.json_field(parse_query("a=1", Some(array_schema)), "a"),
    Some(@json.Json::array([@json.Json::string("1")])),
  )
  assert_eq(parse_query("", Some(scalar)).stringify(), "{}")
  let with_unknown = parse_query("a=1&z=9&z=8", Some(scalar))
  assert_eq(
    @validation.json_field(with_unknown, "z"),
    Some(@json.Json::string("9")),
  )
  match scalar.validate(with_unknown) {
    Ok(validated) => assert_eq(@validation.json_field(validated, "z"), None)
    Err(_) => abort("expected validation to strip unknown keys")
  }
  assert_eq(
    @validation.json_field(parse_query("q=a+b%2Bc", None), "q"),
    Some(@json.Json::string("a b+c")),
  )
}

///|
fn session_requirement(instance : Instance) -> Requirement {
  Requirement::new(name="session", provides=[
    Capability::of("session", instance),
  ])
}

///|
fn csrf_requirement(instance : Instance) -> Requirement {
  Requirement::new(name="csrf", provides=[Capability::of("csrf", instance)], requires=[
    Specific("session", instance),
  ])
}

///|
fn role_requirement(instance : Instance) -> Requirement {
  Requirement::new(name="role", provides=[Capability::of("role", instance)], requires=[
    Specific("session", instance),
  ])
}

///|
fn error_kind(result : Result[Unit, @validation.DeclarationError]) -> String {
  match result {
    Ok(_) => "ok"
    Err(e) => e.kind
  }
}

///|
test "CV-11..16 capability wiring" {
  let a = Instance::new()
  let b = Instance::new()
  assert_eq(
    error_kind(check_requirements([csrf_requirement(a)])),
    "missing_capability",
  )
  assert_eq(
    error_kind(
      check_requirements([csrf_requirement(a), session_requirement(a)]),
    ),
    "capability_order",
  )
  assert_eq(
    error_kind(
      check_requirements([session_requirement(a), csrf_requirement(b)]),
    ),
    "instance_mismatch",
  )
  assert_eq(
    error_kind(
      check_requirements([
        session_requirement(a),
        csrf_requirement(a),
        role_requirement(a),
      ]),
    ),
    "ok",
  )
  assert_eq(
    error_kind(
      check_requirements([session_requirement(a), session_requirement(a)]),
    ),
    "duplicate_requirement_name",
  )
  let other_session = Requirement::new(name="other-session", provides=[
    Capability::of("session", b),
  ])
  assert_eq(
    error_kind(check_requirements([session_requirement(a), other_session])),
    "duplicate_capability",
  )
  let selfish = Requirement::new(
    name="selfish",
    provides=[Capability::anonymous("selfish")],
    requires=[AnyInstance("selfish")],
  )
  assert_eq(error_kind(check_requirements([selfish])), "self_dependency")
  let anonymous_provider = Requirement::new(name="provider", provides=[
    Capability::anonymous("thing"),
  ])
  let any_consumer = Requirement::new(name="consumer", requires=[
    AnyInstance("thing"),
  ])
  assert_eq(
    error_kind(check_requirements([anonymous_provider, any_consumer])),
    "ok",
  )
  let specific_consumer = Requirement::new(name="consumer", requires=[
    Specific("thing", a),
  ])
  assert_eq(
    error_kind(check_requirements([anonymous_provider, specific_consumer])),
    "instance_mismatch",
  )
}

///|
test "CV-17 resolved values by name, capability, position" {
  let a = Instance::new()
  let resolved = match
    Resolved::new([
      (session_requirement(a), "session-value"),
      (csrf_requirement(a), "csrf-value"),
    ]) {
    Ok(r) => r
    Err(e) => abort(e.message())
  }
  assert_eq(resolved.get_by_name("session"), Some("session-value"))
  assert_eq(resolved.get_by_capability("session"), Some("session-value"))
  assert_eq(resolved.get_at(0), Some("session-value"))
  assert_eq(resolved.get_at(1), Some("csrf-value"))
  assert_eq(resolved.get_at(2), None)
}

///|
test "CV-18 headers" {
  let headers = Headers::new([
    ("Content-Type", "application/json"),
    ("X-Trace", "one"),
    ("x-trace", "two"),
  ])
  assert_eq(headers.get("content-type"), Some("application/json"))
  assert_eq(headers.get_all("X-TRACE"), ["one", "two"])
  assert_true(headers.has_duplicates("x-trace"))
  assert_false(headers.has_duplicates("content-type"))
  assert_true(Method::parse("FETCH") is Err(_))
  assert_eq(Method::parse("POST").unwrap(), Post)
}

///|
test "B-34 site origin" {
  assert_true(SiteOrigin::parse("https://example.com/blog") is Err(_))
  assert_true(SiteOrigin::parse("example.com") is Err(_))
  let site = SiteOrigin::parse("HTTPS://Example.COM:443").unwrap()
  assert_eq(site.to_string(), "https://example.com")
  assert_eq(site.absolute_url("/halls").unwrap(), "https://example.com/halls")
  assert_true(absolute_site_url(None, "/halls") is Err(_))
  assert_eq(
    absolute_site_url(Some(site), "/halls").unwrap(),
    "https://example.com/halls",
  )
  let overridden = resolve_site_origin(
    Some(site),
    Some("https://staging.example.com:8443"),
  ).unwrap()
  assert_eq(overridden.unwrap().to_string(), "https://staging.example.com:8443")
  let declared = resolve_site_origin(Some(site), None).unwrap()
  assert_eq(declared.unwrap().to_string(), "https://example.com")
}

///|
test "route param names, stray brackets, and specificity ranks" {
  assert_true(RoutePattern::parse("/users/[_id]") is Ok(_))
  assert_true(RoutePattern::parse("/users/[id_2]") is Ok(_))
  assert_true(RoutePattern::parse("/users/[a]") is Ok(_))
  assert_true(RoutePattern::parse("/users/[9id]") is Err(_))
  assert_true(RoutePattern::parse("/users/[id-]") is Err(_))
  assert_true(RoutePattern::parse("/users/[abc") is Err(_))
  assert_true(RoutePattern::parse("/users/abc]") is Err(_))
  let users = must_pattern("/users/[id]")
  assert_eq(users.match_path("/users/a+b").unwrap().get("id"), Some("a+b"))
  assert_eq(must_pattern("/a/b").match_path("/a"), None)
  assert_eq(must_pattern("/a/[x]").match_path("/a"), None)
  assert_eq(
    RoutePattern::compare_specificity(
      must_pattern("/a"),
      must_pattern("/a/[...r]"),
    ),
    -1,
  )
  assert_eq(
    RoutePattern::compare_specificity(
      must_pattern("/a/[...r]"),
      must_pattern("/a"),
    ),
    1,
  )
  assert_eq(
    RoutePattern::compare_specificity(
      must_pattern("/a/[x]"),
      must_pattern("/a/[...r]"),
    ),
    -1,
  )
  assert_eq(
    RoutePattern::compare_specificity(
      must_pattern("/a/[...r]"),
      must_pattern("/a/[x]"),
    ),
    1,
  )
  assert_eq(
    RoutePattern::compare_specificity(
      must_pattern("/a"),
      must_pattern("/a/[x]"),
    ),
    2,
  )
  assert_eq(
    RoutePattern::compare_specificity(
      must_pattern("/a/[x]"),
      must_pattern("/a"),
    ),
    -2,
  )
  assert_eq(
    RoutePattern::compare_specificity(must_pattern("/a/b"), must_pattern("/a")),
    -3,
  )
  assert_eq(users.match_path("/users/%4a").unwrap().get("id"), Some("J"))
  assert_eq(users.match_path("/users/%4A").unwrap().get("id"), Some("J"))
  assert_eq(users.match_path("/users/%4f").unwrap().get("id"), Some("O"))
  assert_eq(users.match_path("/users/%4F").unwrap().get("id"), Some("O"))
  assert_eq(users.match_path("/users/%c2%a9").unwrap().get("id"), Some("©"))
  assert_eq(users.match_path("/users/%C2%BF").unwrap().get("id"), Some("¿"))
  assert_eq(users.match_path("/users/x%4").unwrap().get("id"), Some("x%4"))
}
