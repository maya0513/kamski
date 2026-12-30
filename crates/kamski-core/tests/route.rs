use kamski_core::{Method, ParamValue, Request, Response, RoutePattern};
use serde_json::json;

fn params(pattern: &str, path: &str) -> Option<Vec<(String, ParamValue)>> {
    RoutePattern::parse(pattern).unwrap().match_path(path)
}

#[test]
fn static_and_param_matching() {
    assert_eq!(params("/", "/"), Some(vec![]));
    assert_eq!(params("/", "/x"), None);
    assert_eq!(
        params("/users/[id]", "/users/42"),
        Some(vec![("id".into(), ParamValue::Single("42".into()))])
    );
    assert_eq!(params("/users/[id]", "/users"), None);
    assert_eq!(params("/users/[id]", "/users/42/posts"), None);
    assert_eq!(params("/users/[id]", "/groups/42"), None);
    assert_eq!(params("/users/new", "/users/new"), Some(vec![]));
}

// Vector 29: rest binds zero or more decoded segments.
#[test]
fn vector_29_rest_parameter() {
    assert_eq!(
        params("/files/[...path]", "/files"),
        Some(vec![("path".into(), ParamValue::Rest(vec![]))])
    );
    assert_eq!(
        params("/files/[...path]", "/files/a%2Fb/c"),
        Some(vec![(
            "path".into(),
            ParamValue::Rest(vec!["a/b".into(), "c".into()])
        )])
    );
}

// Vector 25 at the routing layer: percent-decoding before validation.
#[test]
fn vector_25_percent_decoding() {
    assert_eq!(
        params("/users/[id]", "/users/a%20b"),
        Some(vec![("id".into(), ParamValue::Single("a b".into()))])
    );
    // '+' is literal in a path segment.
    assert_eq!(
        params("/users/[id]", "/users/a+b"),
        Some(vec![("id".into(), ParamValue::Single("a+b".into()))])
    );
}

#[test]
fn empty_segments_are_ignored() {
    assert_eq!(
        params("/items/[id]", "/items/a%20b/"),
        Some(vec![("id".into(), ParamValue::Single("a b".into()))])
    );
    assert_eq!(
        params("/items/[id]", "//items//x"),
        Some(vec![("id".into(), ParamValue::Single("x".into()))])
    );
}

#[test]
fn broken_percent_escapes_pass_through_raw() {
    for raw in ["%zz", "%2", "%", "%ff%fe"] {
        assert_eq!(
            params("/users/[id]", &format!("/users/{raw}")),
            Some(vec![("id".into(), ParamValue::Single(raw.into()))]),
            "{raw}"
        );
    }
}

#[test]
fn control_characters_in_params_do_not_match() {
    assert_eq!(params("/users/[id]", "/users/a%00b"), None);
    assert_eq!(params("/users/[id]", "/users/a%1fb"), None);
    assert_eq!(params("/files/[...path]", "/files/ok/a%7fb"), None);
}

// Vector 30 at the routing layer: both patterns match /users/new, so the
// winner is decided by specificity order in the router (B-02).
#[test]
fn vector_30_both_patterns_match() {
    assert!(params("/users/new", "/users/new").is_some());
    assert!(params("/users/[id]", "/users/new").is_some());
}

#[test]
fn pattern_declaration_errors() {
    for bad in [
        "users/[id]",          // no leading slash
        "",                    // empty
        "/users/[id",          // malformed
        "/users/id]",          // malformed
        "/users/a[id]",        // mixed segment
        "/users/[1id]",        // name starts with a digit
        "/users/[]",           // empty name
        "/users/[id]/[id]",    // duplicate name
        "/users/[id]/[...id]", // duplicate across param/rest
        "/files/[...path]/x",  // rest not last
        "/users//[id]",        // empty segment in pattern
        "/users/",             // trailing slash in pattern
    ] {
        let err = RoutePattern::parse(bad).unwrap_err();
        assert!(err.to_string().contains("route pattern"), "{bad}: {err}");
    }
    assert!(RoutePattern::parse("/").is_ok());
    assert!(RoutePattern::parse("/users/[_id2]").is_ok());
}

#[test]
fn param_name_accessors() {
    let pattern = RoutePattern::parse("/a/[id]/b/[...rest]").unwrap();
    assert_eq!(pattern.param_names(), ["id"]);
    assert_eq!(pattern.rest_names(), ["rest"]);
    assert_eq!(pattern.all_param_names(), ["id", "rest"]);
    assert_eq!(pattern.as_str(), "/a/[id]/b/[...rest]");
}

#[test]
fn method_parsing() {
    for (text, method) in [
        ("GET", Method::Get),
        ("HEAD", Method::Head),
        ("OPTIONS", Method::Options),
        ("POST", Method::Post),
        ("PUT", Method::Put),
        ("PATCH", Method::Patch),
        ("DELETE", Method::Delete),
    ] {
        assert_eq!(Method::parse(text), Some(method));
        assert_eq!(method.as_str(), text);
    }
    assert_eq!(Method::parse("get"), None);
    assert_eq!(Method::parse(""), None);
    assert_eq!(Method::parse("FETCH"), None);
}

#[test]
fn request_headers_are_case_insensitive() {
    let req = Request::new(
        Method::Get,
        "/x",
        "",
        vec![
            ("Content-Type".into(), "application/json".into()),
            ("Cookie".into(), "a=1".into()),
            ("cookie".into(), "b=2".into()),
        ],
        vec![],
    );
    assert_eq!(req.header("content-type"), Some("application/json"));
    assert_eq!(req.header("CONTENT-TYPE"), Some("application/json"));
    assert_eq!(req.headers_all("cookie"), ["a=1", "b=2"]);
    assert_eq!(req.header("missing"), None);
}

#[test]
fn response_constructors() {
    let res = Response::error(404, "not_found");
    assert_eq!(res.status, 404);
    assert_eq!(res.header("content-type"), Some("application/json"));
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&res.body).unwrap(),
        json!({ "error": "not_found" })
    );

    let res = Response::json(201, &json!({ "id": 1 }));
    assert_eq!(res.status, 201);
    assert_eq!(res.body, br#"{"id":1}"#);

    let res = Response::no_content(204);
    assert!(res.body.is_empty());
    assert!(res.headers.is_empty());
}

#[test]
fn specificity_order_is_static_then_param_then_rest() {
    use std::cmp::Ordering;

    let cmp = |a: &str, b: &str| {
        RoutePattern::parse(a)
            .unwrap()
            .specificity_cmp(&RoutePattern::parse(b).unwrap())
    };
    assert_eq!(cmp("/users/new", "/users/[id]"), Ordering::Less);
    assert_eq!(cmp("/users/[id]", "/users/new"), Ordering::Greater);
    assert_eq!(cmp("/files/[name]", "/files/[...path]"), Ordering::Less);
    assert_eq!(cmp("/files/[...path]", "/files/[name]"), Ordering::Greater);
    // An exact ending beats a rest parameter matching zero segments.
    assert_eq!(cmp("/files", "/files/[...path]"), Ordering::Less);
    assert_eq!(cmp("/a/[x]", "/a/[x]/[...rest]"), Ordering::Less);
    // Comparison is segment by segment: the first differing segment
    // decides, even if a later segment is static in the other pattern.
    assert_eq!(cmp("/a/b/[y]", "/a/[x]/c"), Ordering::Less);
    assert_eq!(cmp("/a/[id]", "/b/[name]"), Ordering::Equal);
    // Equal specificity is the router's registration-order tie-break;
    // parameter names and static text do not take part.
    assert_eq!(cmp("/users/[id]", "/users/[name]"), Ordering::Equal);
    assert_eq!(cmp("/users/new", "/users/old"), Ordering::Equal);
}

#[test]
fn parameter_names_and_bracket_segments_are_validated() {
    assert!(RoutePattern::parse("/users/[user_id]").is_ok());
    assert!(RoutePattern::parse("/users/[user-id]").is_err());
    let error = RoutePattern::parse("/users/[id").err().unwrap().to_string();
    assert!(error.contains("malformed parameter"), "{error}");
    let error = RoutePattern::parse("/users/id]").err().unwrap().to_string();
    assert!(error.contains("malformed parameter"), "{error}");
    assert!(RoutePattern::parse("/users/a[b").is_err());
    assert!(RoutePattern::parse("/users/a]b").is_err());
}
