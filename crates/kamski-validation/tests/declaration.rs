use kamski_validation::*;
use serde_json::json;

#[test]
fn inapplicable_constraints_are_declaration_errors() {
    assert!(number().min_length(1).is_err());
    assert!(string().min(1.0).is_err());
    assert!(string().int().is_err());
    assert!(boolean().pattern("x").is_err());
    // email/date declare no length bounds (spec V-7).
    assert!(email().min_length(3).is_err());
    assert!(date().max_length(10).is_err());
    assert!(array(string()).pattern("x").is_err());
    assert!(coerce_boolean().int().is_err());
    assert!(file(FileOptions::default()).unwrap().min_length(1).is_err());
    assert!(reference("authors").unwrap().pattern("x").is_err());
    // An undescribed schema takes no further constraints.
    assert!(undescribed(string()).min_length(1).is_err());
    let err = number().min_length(1).unwrap_err();
    assert!(err.to_string().contains("min_length"));
    assert!(err.to_string().contains("number"));
}

#[test]
fn contradictory_or_nonfinite_bounds_are_declaration_errors() {
    assert!(string().min_length(5).unwrap().max_length(2).is_err());
    assert!(string().max_length(2).unwrap().min_length(5).is_err());
    assert!(
        array(string())
            .min_length(2)
            .unwrap()
            .max_length(1)
            .is_err()
    );
    assert!(number().min(3.0).unwrap().max(2.0).is_err());
    assert!(number().max(2.0).unwrap().min(3.0).is_err());
    assert!(number().min(f64::NAN).is_err());
    assert!(number().max(f64::INFINITY).is_err());
    assert!(coerce_number().min(f64::NEG_INFINITY).is_err());
    // Equal bounds are fine.
    assert!(string().min_length(2).unwrap().max_length(2).is_ok());
    assert!(number().min(2.0).unwrap().max(2.0).is_ok());
}

#[test]
#[should_panic(expected = "twice")]
fn duplicate_object_field_panics_at_declaration() {
    let _ = object(vec![("a", string()), ("a", number())]);
}

#[test]
#[should_panic(expected = "no branches")]
fn empty_union_panics_at_declaration() {
    let _ = union(vec![]);
}

#[test]
fn string_like_and_string_array_for_params_check() {
    // Spec B-10 shapes.
    assert!(string().is_string_like());
    assert!(coerce_number().is_string_like());
    assert!(coerce_boolean().is_string_like());
    assert!(email().is_string_like());
    assert!(literal(json!("x")).is_string_like());
    assert!(!literal(json!(1)).is_string_like());
    assert!(optional(string()).is_string_like());
    assert!(union(vec![literal(json!("a")), literal(json!("b"))]).is_string_like());
    assert!(!union(vec![string(), number()]).is_string_like());
    assert!(!number().is_string_like());
    assert!(!boolean().is_string_like());
    assert!(!object(vec![]).is_string_like());
    assert!(!array(string()).is_string_like());

    assert!(array(string()).is_string_array());
    assert!(array(coerce_number()).is_string_array());
    assert!(!optional(array(string())).is_string_array());
    assert!(!array(number()).is_string_array());
    assert!(!array(optional(string())).is_string_array());
    assert!(!string().is_string_array());
}

#[test]
fn array_like_for_query_collection() {
    assert!(array(string()).is_array_like());
    assert!(optional(array(string())).is_array_like());
    assert!(union(vec![array(string()), string()]).is_array_like());
    assert!(!string().is_array_like());
    assert!(!optional(string()).is_array_like());
}

#[test]
fn kind_names() {
    assert_eq!(string().kind(), "string");
    assert_eq!(coerce_number().kind(), "coerce_number");
    assert_eq!(object(vec![]).kind(), "object");
    assert_eq!(file(FileOptions::default()).unwrap().kind(), "file");
    assert_eq!(reference("authors").unwrap().kind(), "reference");
    assert_eq!(undescribed(string()).kind(), "undescribed");
    assert!(object(vec![("a", string())]).object_fields().is_some());
    assert!(string().object_fields().is_none());
}
