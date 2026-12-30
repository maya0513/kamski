use kamski_validation::*;
use serde_json::json;

fn codes(result: Result<Value, Vec<Issue>>) -> Vec<&'static str> {
    result.unwrap_err().iter().map(|i| i.code).collect()
}

// Vector 35: optional key drops, unknown key stripped.
#[test]
fn vector_35_object_strip_and_optional_drop() {
    let schema = object(vec![
        ("name", string().min_length(1).unwrap()),
        ("nick", optional(string())),
    ]);
    let value = validate(&schema, &json!({ "name": "aya", "extra": 1 })).unwrap();
    assert_eq!(value, json!({ "name": "aya" }));
    // A present optional value is kept; explicit null is not absence.
    let value = validate(&schema, &json!({ "name": "aya", "nick": "a" })).unwrap();
    assert_eq!(value, json!({ "name": "aya", "nick": "a" }));
    assert_eq!(
        codes(validate(&schema, &json!({ "name": "aya", "nick": null }))),
        ["not_a_string"]
    );
}

// Vector 36: array element issues with index paths.
#[test]
fn vector_36_array_element_issues() {
    let schema = array(number().int().unwrap());
    let issues = validate(&schema, &json!([1, "a", 2.5])).unwrap_err();
    assert_eq!(issues.len(), 2);
    assert_eq!(issues[0].path, [PathSegment::Index(1)]);
    assert_eq!(issues[0].code, "not_a_number");
    assert_eq!(issues[0].message, "1 must be a number");
    assert_eq!(issues[0].params["field"], json!("1"));
    assert_eq!(issues[1].path, [PathSegment::Index(2)]);
    assert_eq!(issues[1].code, "not_an_integer");
}

#[test]
fn strict_types_no_implicit_conversion() {
    assert_eq!(codes(validate(&string(), &json!(2))), ["not_a_string"]);
    assert_eq!(codes(validate(&number(), &json!("2"))), ["not_a_number"]);
    assert_eq!(
        codes(validate(&boolean(), &json!("true"))),
        ["not_a_boolean"]
    );
    assert_eq!(codes(validate(&null(), &json!(0))), ["not_null"]);
    assert!(validate(&null(), &Value::Null).is_ok());
    assert!(validate(&literal(json!("morning")), &json!("morning")).is_ok());
    assert_eq!(
        codes(validate(&literal(json!("morning")), &json!("night"))),
        ["not_a_literal"]
    );
    // Numeric literal equality is by value, not representation.
    assert!(validate(&literal(json!(1)), &json!(1.0)).is_ok());
}

#[test]
fn bounds_are_inclusive() {
    let s = string().min_length(2).unwrap().max_length(3).unwrap();
    assert!(validate(&s, &json!("ab")).is_ok());
    assert!(validate(&s, &json!("abc")).is_ok());
    assert_eq!(codes(validate(&s, &json!("a"))), ["string_too_short"]);
    assert_eq!(codes(validate(&s, &json!("abcd"))), ["string_too_long"]);
    let n = number().min(1.0).unwrap().max(2.0).unwrap();
    assert!(validate(&n, &json!(1)).is_ok());
    assert!(validate(&n, &json!(2)).is_ok());
    assert_eq!(codes(validate(&n, &json!(0.5))), ["too_small"]);
    assert_eq!(codes(validate(&n, &json!(2.5))), ["too_big"]);
    let a = array(string()).min_length(1).unwrap();
    assert_eq!(codes(validate(&a, &json!([]))), ["array_too_short"]);
    assert_eq!(codes(validate(&a, &json!("x"))), ["not_an_array"]);
}

#[test]
fn string_length_counts_scalar_values() {
    // One astral character: 1 here, 2 under JavaScript String.length.
    let s = string().max_length(1).unwrap();
    assert!(validate(&s, &json!("\u{1f600}")).is_ok());
}

#[test]
fn pattern_search_and_regex_dialect() {
    let zip = string().pattern(r"^\d{3}-\d{4}$").unwrap();
    assert!(validate(&zip, &json!("100-0001")).is_ok());
    let issues = validate(&zip, &json!("1000001")).unwrap_err();
    assert_eq!(issues[0].code, "pattern_mismatch");
    assert_eq!(
        issues[0].message,
        "value does not match the required format"
    );
    // Unanchored search, like RegExp.prototype.test.
    let contains = string().pattern("b").unwrap();
    assert!(validate(&contains, &json!("abc")).is_ok());
    // Rust regex dialect: \d is Unicode-aware (JS without the u flag is not).
    let digits = string().pattern(r"^\d+$").unwrap();
    assert!(validate(&digits, &json!("\u{663}")).is_ok());
    // Lookaround is a declaration error, not a runtime surprise.
    assert!(string().pattern("(?=a)b").is_err());
    assert!(string().pattern("(").is_err());
}

#[test]
fn coerce_number_reads_only_strings() {
    let schema = coerce_number().int().unwrap().min(1.0).unwrap();
    assert_eq!(validate(&schema, &json!(" 2 ")).unwrap(), json!(2));
    assert_eq!(codes(validate(&schema, &json!("abc"))), ["not_a_number"]);
    assert_eq!(codes(validate(&schema, &json!(""))), ["not_a_number"]);
    assert_eq!(codes(validate(&schema, &json!("  "))), ["not_a_number"]);
    assert_eq!(
        codes(validate(&schema, &json!("Infinity"))),
        ["not_a_number"]
    );
    assert_eq!(codes(validate(&schema, &json!("inf"))), ["not_a_number"]);
    assert_eq!(codes(validate(&schema, &json!("NaN"))), ["not_a_number"]);
    // Non-string input is a type error, not a parse failure (V-09),
    // even when already numeric.
    assert_eq!(codes(validate(&schema, &json!(2))), ["not_a_string"]);
    assert_eq!(codes(validate(&schema, &json!("2.5"))), ["not_an_integer"]);
    assert_eq!(codes(validate(&schema, &json!("0"))), ["too_small"]);
    // JavaScript Number("0x10") is 16; the Rust parser does not read hex.
    assert_eq!(codes(validate(&schema, &json!("0x10"))), ["not_a_number"]);
}

#[test]
fn coerce_boolean_reads_only_known_words() {
    let schema = coerce_boolean();
    assert_eq!(validate(&schema, &json!(" true ")).unwrap(), json!(true));
    assert_eq!(validate(&schema, &json!("on")).unwrap(), json!(true));
    assert_eq!(validate(&schema, &json!("false")).unwrap(), json!(false));
    assert_eq!(validate(&schema, &json!("off")).unwrap(), json!(false));
    for bad in ["1", "yes", "TRUE", ""] {
        assert_eq!(codes(validate(&schema, &json!(bad))), ["not_a_boolean"]);
    }
    assert_eq!(codes(validate(&schema, &json!(true))), ["not_a_string"]);
}

#[test]
fn email_and_date_are_validated_not_normalized() {
    assert_eq!(
        validate(&email(), &json!("Mina@Example.COM")).unwrap(),
        json!("Mina@Example.COM")
    );
    for bad in [
        "mina",
        "mina@",
        "@example.com",
        "a b@example.com",
        "a@example",
    ] {
        assert_eq!(codes(validate(&email(), &json!(bad))), ["invalid_email"]);
    }
    assert!(validate(&date(), &json!("2028-02-29")).is_ok());
    assert!(validate(&date(), &json!("2000-02-29")).is_ok());
    for bad in [
        "2027-02-29",
        "1900-02-29",
        "0000-01-01",
        "2028-13-01",
        "2028-04-31",
        "2028-2-9",
        "2028/02/09",
    ] {
        assert_eq!(codes(validate(&date(), &json!(bad))), ["invalid_date"]);
    }
    assert_eq!(codes(validate(&date(), &json!(20280229))), ["invalid_date"]);
}

#[test]
fn object_and_union_semantics() {
    assert_eq!(
        codes(validate(&object(vec![]), &json!(null))),
        ["not_an_object"]
    );
    assert_eq!(
        codes(validate(&object(vec![]), &json!([]))),
        ["not_an_object"]
    );
    let schema = object(vec![
        ("hallId", string().min_length(1).unwrap()),
        ("purpose", string().min_length(1).unwrap()),
    ]);
    // Vector 17 shape: both failures, in declaration order.
    let issues = validate(&schema, &json!({ "purpose": "", "hallId": "" })).unwrap_err();
    let fields: Vec<&str> = issues
        .iter()
        .map(|i| i.params["field"].as_str().unwrap())
        .collect();
    assert_eq!(fields, ["hallId", "purpose"]);
    // Missing required field.
    let issues = validate(&schema, &json!({ "hallId": "h1" })).unwrap_err();
    assert_eq!(issues[0].code, "required");
    assert_eq!(issues[0].message, "purpose is required");
    assert_eq!(issues[0].path, [PathSegment::Key("purpose".to_string())]);

    let slot = union(vec![literal(json!("morning")), literal(json!("afternoon"))]);
    assert_eq!(
        validate(&slot, &json!("morning")).unwrap(),
        json!("morning")
    );
    // Vector 16 shape: a single no_union_match issue, no per-branch issues.
    let issues = validate(&slot, &json!("night")).unwrap_err();
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0].code, "no_union_match");
    // First matching branch wins, including its stripping.
    let either = union(vec![
        object(vec![("a", string())]),
        object(vec![("b", string())]),
    ]);
    assert_eq!(
        validate(&either, &json!({ "a": "x", "b": "y" })).unwrap(),
        json!({ "a": "x" })
    );
}

#[test]
fn issue_cap_is_100() {
    let schema = array(number());
    let value = Value::Array(vec![json!("x"); 150]);
    let issues = validate(&schema, &value).unwrap_err();
    assert_eq!(issues.len(), 100);
}

#[test]
fn issue_json_shape() {
    // Vector 26 shape at the validation layer.
    let schema = object(vec![("id", string().min_length(2).unwrap())]);
    let issues = validate(&schema, &json!({ "id": "a" })).unwrap_err();
    assert_eq!(
        serde_json::to_value(&issues[0]).unwrap(),
        json!({
            "path": ["id"],
            "code": "string_too_short",
            "message": "id must be at least 2 characters long",
            "params": { "field": "id", "minLength": 2 }
        })
    );
}

#[test]
fn array_pattern_and_reference_issue_messages_and_params() {
    let short = validate(&array(string()).min_length(2).unwrap(), &json!(["x"])).unwrap_err();
    assert_eq!(short.len(), 1);
    assert_eq!(short[0].code, "array_too_short");
    assert_eq!(short[0].message, "value must contain at least 2 items");
    assert_eq!(
        Value::Object(short[0].params.clone()),
        json!({ "field": "value", "minLength": 2 })
    );
    let long = validate(&array(string()).max_length(1).unwrap(), &json!(["x", "y"])).unwrap_err();
    assert_eq!(long.len(), 1);
    assert_eq!(long[0].code, "array_too_long");
    assert_eq!(long[0].message, "value must contain at most 1 items");
    assert_eq!(
        Value::Object(long[0].params.clone()),
        json!({ "field": "value", "maxLength": 1 })
    );
    let patterned = validate(&string().pattern("^a").unwrap(), &json!("bca")).unwrap_err();
    assert_eq!(patterned.len(), 1);
    assert_eq!(patterned[0].code, "pattern_mismatch");
    assert_eq!(
        patterned[0].message,
        "value does not match the required format"
    );
    assert_eq!(
        Value::Object(patterned[0].params.clone()),
        json!({ "field": "value" })
    );
    let reference = validate(&reference("halls").unwrap(), &json!(1)).unwrap_err();
    assert_eq!(reference.len(), 1);
    assert_eq!(reference[0].code, "not_a_reference");
    assert_eq!(
        reference[0].message,
        "value must be the id of an entry in the halls collection"
    );
    assert_eq!(
        Value::Object(reference[0].params.clone()),
        json!({ "field": "value", "collection": "halls" })
    );
}

#[test]
fn email_and_date_boundaries() {
    assert!(validate(&email(), &json!("a@b.co")).is_ok());
    let local = "a".repeat(64);
    let domain = format!("{}.{}.{}", "b".repeat(63), "c".repeat(63), "d".repeat(61));
    let longest = format!("{local}@{domain}");
    assert_eq!(longest.chars().count(), 254);
    assert!(validate(&email(), &json!(longest)).is_ok());
    assert!(validate(&date(), &json!("2028-10-31")).is_ok());
    for bad in ["2028-11-31", "2028-02-29x"] {
        assert_eq!(codes(validate(&date(), &json!(bad))), ["invalid_date"]);
    }
}

#[test]
fn literal_equality_compares_numbers_arrays_and_objects() {
    assert_eq!(
        codes(validate(&literal(json!(1)), &json!(2))),
        ["not_a_literal"]
    );
    assert!(
        validate(
            &literal(json!(18446744073709551615u64)),
            &json!(18446744073709551615u64)
        )
        .is_ok()
    );
    assert_eq!(
        codes(validate(
            &literal(json!(18446744073709551615u64)),
            &json!(9223372036854775808u64)
        )),
        ["not_a_literal"]
    );
    assert!(validate(&literal(json!([1, 2])), &json!([1, 2])).is_ok());
    assert_eq!(
        codes(validate(&literal(json!([1, 2])), &json!([1]))),
        ["not_a_literal"]
    );
    assert_eq!(
        codes(validate(&literal(json!([1])), &json!([1, 2]))),
        ["not_a_literal"]
    );
    assert!(validate(&literal(json!({ "a": 1 })), &json!({ "a": 1 })).is_ok());
    assert_eq!(
        codes(validate(&literal(json!({})), &json!({ "a": 1 }))),
        ["not_a_literal"]
    );
    assert_eq!(
        codes(validate(&literal(json!({ "a": 1 })), &json!({}))),
        ["not_a_literal"]
    );
}

#[test]
fn issue_cap_holds_when_one_item_adds_two_issues() {
    let schema = array(number().int().unwrap().min(2.0).unwrap());
    let mut items = vec![json!("x"); 99];
    items.push(json!(1.5));
    let issues = validate(&schema, &Value::Array(items)).unwrap_err();
    assert_eq!(issues.len(), 100);
}


#[test]
fn integral_numbers_normalize_at_the_i64_edges() {
    assert_eq!(
        validate(&number(), &json!(-9223372036854775808.0)).unwrap(),
        json!(-9223372036854775808i64)
    );
    assert_eq!(
        validate(&number(), &json!(9223372036854775808.0)).unwrap(),
        json!(9223372036854775808.0)
    );
}
