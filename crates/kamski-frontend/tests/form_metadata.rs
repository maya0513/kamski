use kamski_frontend::{FormBodyKind, collect_form_entries, form_metadata};
use kamski_validation::{
    FileOptions, array, boolean, coerce_boolean, coerce_number, date, email, file, number, object,
    optional, string, undescribed,
};
use serde_json::json;

#[test]
fn form_metadata_derives_field_bindings() {
    let body = object(vec![
        ("email", email()),
        ("birth", optional(date())),
        ("age", coerce_number()),
        ("agree", coerce_boolean()),
        ("count", number()),
        ("flag", boolean()),
        ("name", string()),
        ("tags", array(string())),
        (
            "avatar",
            file(FileOptions {
                max_size: Some(1024),
                types: Some(vec!["image/png".to_string()]),
            })
            .unwrap(),
        ),
    ]);
    let metadata = form_metadata(Some(&body), FormBodyKind::Multipart).unwrap();
    assert!(metadata.multipart);
    let by_name = |name: &str| {
        metadata
            .fields
            .iter()
            .find(|field| field.name == name)
            .unwrap()
    };
    assert_eq!(by_name("email").input_type, "email");
    assert!(by_name("email").required);
    assert_eq!(by_name("birth").input_type, "date");
    assert!(!by_name("birth").required);
    assert_eq!(by_name("age").input_type, "text", "coerce binds raw string");
    assert_eq!(by_name("agree").input_type, "text");
    assert_eq!(by_name("count").input_type, "number");
    assert_eq!(by_name("flag").input_type, "checkbox");
    assert_eq!(by_name("name").input_type, "text");
    assert!(by_name("tags").multiple);
    assert_eq!(by_name("tags").input_type, "text");
    assert_eq!(by_name("avatar").input_type, "file");
    assert_eq!(
        by_name("avatar").accept,
        Some(vec!["image/png".to_string()])
    );
    assert_eq!(by_name("avatar").max_size, Some(1024));
}

#[test]
fn form_metadata_empty_and_refusals() {
    assert!(
        form_metadata(None, FormBodyKind::Json)
            .unwrap()
            .fields
            .is_empty()
    );
    assert!(
        form_metadata(Some(&string()), FormBodyKind::Json)
            .unwrap()
            .fields
            .is_empty(),
        "non-object body has no fields"
    );
    // A file-shaped object is an object, not a file.
    let shaped = object(vec![(
        "upload",
        object(vec![
            ("name", string()),
            ("type", string()),
            ("size", number()),
        ]),
    )]);
    assert!(form_metadata(Some(&shaped), FormBodyKind::Multipart).is_err());
    let undescribed_field = object(vec![("x", undescribed(string()))]);
    assert!(form_metadata(Some(&undescribed_field), FormBodyKind::Form).is_err());
    let nested_array = object(vec![("xs", array(optional(string())))]);
    assert!(form_metadata(Some(&nested_array), FormBodyKind::Form).is_err());
}

#[test]
fn collect_form_entries_applies_shared_rules() {
    let body = object(vec![
        ("name", string()),
        ("tags", array(string())),
        ("age", optional(coerce_number())),
    ]);
    let metadata = form_metadata(Some(&body), FormBodyKind::Form).unwrap();
    let entries = vec![
        ("name".to_string(), json!("first")),
        ("name".to_string(), json!("second")),
        ("tags".to_string(), json!("a")),
        ("tags".to_string(), json!("b")),
        ("age".to_string(), json!("")),
        ("undeclared".to_string(), json!("drop")),
    ];
    assert_eq!(
        collect_form_entries(&metadata, &entries),
        json!({"name": "first", "tags": ["a", "b"]}),
        "scalar first wins, array collects, empty optional coerce omitted"
    );
    let entries = vec![("age".to_string(), json!("42"))];
    assert_eq!(
        collect_form_entries(&metadata, &entries),
        json!({"age": "42"})
    );
}
