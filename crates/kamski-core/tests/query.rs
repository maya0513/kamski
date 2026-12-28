use kamski_core::parse_query;
use kamski_validation::*;
use serde_json::json;

// Vectors 27/28 at the query-reading layer.
#[test]
fn vector_27_scalar_first_value_wins() {
    let schema = object(vec![(
        "page",
        coerce_number().int().unwrap().min(1.0).unwrap(),
    )]);
    let value = parse_query("page=2&page=abc", &schema);
    assert_eq!(value, json!({ "page": "2" }));
    assert_eq!(validate(&schema, &value).unwrap(), json!({ "page": 2 }));

    let value = parse_query("page=abc", &schema);
    let issues = validate(&schema, &value).unwrap_err();
    assert_eq!(issues[0].path, [PathSegment::Key("page".to_string())]);
    assert_eq!(issues[0].code, "not_a_number");

    // Missing key stays missing; required-ness is validation's job.
    let value = parse_query("", &schema);
    assert_eq!(value, json!({}));
    assert_eq!(validate(&schema, &value).unwrap_err()[0].code, "required");
}

#[test]
fn array_declared_keys_collect_all_values() {
    let schema = object(vec![
        ("tag", array(string())),
        ("opt", optional(array(string()))),
        ("one", string()),
    ]);
    let value = parse_query("tag=a&tag=b&opt=x&one=1&one=2", &schema);
    assert_eq!(
        value,
        json!({ "tag": ["a", "b"], "opt": ["x"], "one": "1" })
    );
    // Single value still wraps in an array.
    assert_eq!(parse_query("tag=a", &schema), json!({ "tag": ["a"] }));
}

#[test]
fn query_decoding() {
    let schema = object(vec![("q", string())]);
    assert_eq!(parse_query("q=a+b", &schema), json!({ "q": "a b" }));
    assert_eq!(parse_query("q=a%2Bb", &schema), json!({ "q": "a+b" }));
    assert_eq!(parse_query("q=%zz", &schema), json!({ "q": "%zz" }));
    assert_eq!(parse_query("q", &schema), json!({ "q": "" }));
    assert_eq!(parse_query("q=", &schema), json!({ "q": "" }));
    assert_eq!(parse_query("&&q=x&", &schema), json!({ "q": "x" }));
    // Undeclared keys are kept (first wins) and stripped by validation.
    let value = parse_query("q=x&admin=true&admin=false", &schema);
    assert_eq!(validate(&schema, &value).unwrap(), json!({ "q": "x" }));
}
