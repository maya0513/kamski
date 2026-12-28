//! Introspection shapes other layers consume (spec V-02, B-05, B-30,
//! F-23) and the reference schema (C-03).

use kamski_validation::*;
use serde_json::json;

fn codes(result: Result<Value, Vec<Issue>>) -> Vec<&'static str> {
    result.unwrap_err().iter().map(|i| i.code).collect()
}

#[test]
fn reference_schema() {
    let schema = reference("authors").unwrap();
    assert_eq!(validate(&schema, &json!("a1")).unwrap(), json!("a1"));
    for bad in [json!(""), json!("  "), json!(1), json!(null)] {
        assert_eq!(codes(validate(&schema, &bad)), ["not_a_reference"]);
    }
    assert!(reference("").is_err());
    assert!(reference("two words").is_err());
    assert!(schema.is_string_like());
    assert_eq!(schema.kind(), "reference");
}

#[test]
fn placement_and_form_introspection() {
    let body = object(vec![
        ("page", coerce_number()),
        ("upload", optional(file(FileOptions::default()).unwrap())),
    ]);
    assert!(body.contains_coerce());
    assert!(body.contains_file());
    assert!(!object(vec![("a", string())]).contains_coerce());
    assert!(undescribed(coerce_boolean()).contains_coerce());
    assert_eq!(email().form_input_type(), Some("email"));
    assert_eq!(date().form_input_type(), Some("date"));
    assert_eq!(
        file(FileOptions::default()).unwrap().form_input_type(),
        Some("file")
    );
    assert_eq!(coerce_number().form_input_type(), Some("text"));
    assert_eq!(coerce_boolean().form_input_type(), Some("text"));
    assert_eq!(optional(email()).form_input_type(), Some("email"));
    assert_eq!(object(vec![]).form_input_type(), None);
    assert_eq!(array(string()).form_input_type(), None);
}

#[test]
fn json_schema_shapes() {
    let schema = object(vec![
        ("email", email()),
        (
            "page",
            optional(coerce_number().int().unwrap().min(1.0).unwrap()),
        ),
        ("tags", array(string()).max_length(3).unwrap()),
        ("flag", coerce_boolean()),
    ]);
    assert_eq!(
        schema.json_schema().unwrap(),
        json!({
            "type": "object",
            "properties": {
                "email": { "type": "string", "format": "email", "maxLength": 254 },
                "page": { "type": "integer", "minimum": 1 },
                "tags": { "type": "array", "items": { "type": "string" }, "maxItems": 3 },
                "flag": { "type": "boolean" }
            },
            "required": ["email", "tags", "flag"]
        })
    );
    assert_eq!(
        file(FileOptions::default()).unwrap().json_schema().unwrap(),
        json!({ "type": "string", "format": "binary" })
    );
    assert_eq!(
        union(vec![string(), null()]).json_schema().unwrap(),
        json!({ "anyOf": [{ "type": "string" }, { "type": "null" }] })
    );
}

#[test]
fn pattern_is_stateless_across_calls() {
    let schema = string().pattern("^a+$").unwrap();
    for _ in 0..3 {
        assert!(validate(&schema, &json!("aaa")).is_ok());
        assert_eq!(
            codes(validate(&schema, &json!("aab"))),
            ["pattern_mismatch"]
        );
    }
    assert_eq!(schema.clone(), schema);
    assert!(format!("{schema:?}").contains("^a+$"));
}
