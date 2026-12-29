//! Conformance vectors 1.1-1.16 from the specification (validation
//! V-01..V-09), plus the introspection shapes other layers consume.

use kamski_validation::*;
use serde_json::json;

fn codes(result: Result<Value, Vec<Issue>>) -> Vec<&'static str> {
    result.unwrap_err().iter().map(|i| i.code).collect()
}

fn upload(name: &str, kind: &str, size: u64) -> Value {
    json!({ "name": name, "type": kind, "size": size, "bytes": [104, 105] })
}

// 1.1: maxSize boundary is inclusive; params carry maxSize.
#[test]
fn vector_1_1_file_max_size() {
    let schema = file(FileOptions {
        max_size: Some(10),
        types: None,
    })
    .unwrap();
    assert!(validate(&schema, &upload("a.txt", "text/plain", 10)).is_ok());
    let issues = validate(&schema, &upload("a.txt", "text/plain", 11)).unwrap_err();
    assert_eq!(issues[0].code, "file_too_large");
    assert_eq!(issues[0].params["maxSize"], json!(10));
    assert_eq!(issues[0].params["field"], json!("value"));
    // The transport payload beside name/type/size passes through.
    let kept = validate(&schema, &upload("a.txt", "text/plain", 2)).unwrap();
    assert_eq!(kept["bytes"], json!([104, 105]));
}

// 1.2 / 1.3: MIME essence matching; the message lists declared types.
#[test]
fn vector_1_2_1_3_file_types_essence() {
    let schema = file(FileOptions {
        max_size: None,
        types: Some(vec!["text/plain".into(), "image/png".into()]),
    })
    .unwrap();
    assert!(validate(&schema, &upload("a.txt", "text/plain; charset=utf-8", 1)).is_ok());
    assert!(validate(&schema, &upload("a.txt", " Text/Plain ", 1)).is_ok());
    let issues = validate(&schema, &upload("a.jpg", "image/jpeg", 1)).unwrap_err();
    assert_eq!(issues[0].code, "invalid_file_type");
    assert_eq!(
        issues[0].params["types"],
        json!(["text/plain", "image/png"])
    );
    assert!(issues[0].message.contains("text/plain, image/png"));
    // Declared side is trimmed/lowercased/essence-normalized too, and
    // duplicates after normalization collapse.
    let declared = file(FileOptions {
        max_size: None,
        types: Some(vec![
            " Text/Plain; charset=utf-8 ".into(),
            "text/plain".into(),
        ]),
    })
    .unwrap();
    assert_eq!(
        declared.description().unwrap()["types"],
        json!(["text/plain"])
    );
}

// 1.4: non-file shapes are not_a_file.
#[test]
fn vector_1_4_not_a_file() {
    let schema = file(FileOptions::default()).unwrap();
    for bad in [
        json!(null),
        json!("a.txt"),
        json!({ "name": 1, "type": "text/plain", "size": 1 }),
        json!({ "name": "a.txt", "size": 1 }),
        json!({ "name": "a.txt", "type": "text/plain", "size": -1 }),
        json!({ "name": "a.txt", "type": "text/plain", "size": 1.5 }),
        json!({ "name": "a.txt", "type": "text/plain", "size": "1" }),
    ] {
        assert_eq!(codes(validate(&schema, &bad)), ["not_a_file"], "{bad}");
    }
    // Size and type violations are reported together.
    let both = file(FileOptions {
        max_size: Some(1),
        types: Some(vec!["text/plain".into()]),
    })
    .unwrap();
    assert_eq!(
        codes(validate(&both, &upload("a.jpg", "image/jpeg", 2))),
        ["file_too_large", "invalid_file_type"]
    );
}

#[test]
fn file_declaration_errors() {
    assert!(
        file(FileOptions {
            max_size: None,
            types: Some(vec![]),
        })
        .is_err()
    );
    assert!(
        file(FileOptions {
            max_size: None,
            types: Some(vec!["plain".into()]),
        })
        .is_err()
    );
    assert!(
        file(FileOptions {
            max_size: None,
            types: Some(vec!["text/".into()]),
        })
        .is_err()
    );
    let err = file(FileOptions {
        max_size: None,
        types: Some(vec!["image/*".into()]),
    })
    .unwrap_err();
    assert!(err.to_string().contains("image/*"));
    // Constraint methods apply to file schemas only.
    assert!(string().max_size(1).is_err());
    assert!(string().file_types(vec!["text/plain".into()]).is_err());
    let schema = file(FileOptions::default())
        .unwrap()
        .max_size(3)
        .unwrap()
        .file_types(vec!["text/plain".into()])
        .unwrap();
    assert_eq!(
        schema.description().unwrap(),
        json!({ "kind": "file", "maxSize": 3, "types": ["text/plain"] })
    );
}

// 1.5 / 1.6: descriptions, with unset options absent.
#[test]
fn vector_1_5_1_6_descriptions() {
    assert_eq!(
        email().description().unwrap(),
        json!({ "kind": "string", "format": "email", "maxLength": 254 })
    );
    assert_eq!(
        date().description().unwrap(),
        json!({ "kind": "string", "format": "date", "maxLength": 10 })
    );
    assert_eq!(string().description().unwrap(), json!({ "kind": "string" }));
    let n = number().int().unwrap().min(1.0).unwrap().max(5.0).unwrap();
    assert_eq!(
        n.description().unwrap(),
        json!({ "kind": "number", "int": true, "min": 1, "max": 5 })
    );
    assert_eq!(number().description().unwrap(), json!({ "kind": "number" }));
    assert_eq!(
        coerce_boolean().description().unwrap(),
        json!({ "kind": "coerce-boolean" })
    );
    assert_eq!(
        coerce_number().min(0.5).unwrap().description().unwrap(),
        json!({ "kind": "coerce-number", "min": 0.5 })
    );
    let s = string().min_length(1).unwrap().pattern("^a").unwrap();
    assert_eq!(
        s.description().unwrap(),
        json!({ "kind": "string", "minLength": 1, "pattern": "^a" })
    );
    let a = array(string())
        .min_length(1)
        .unwrap()
        .max_length(3)
        .unwrap();
    assert_eq!(
        a.description().unwrap(),
        json!({ "kind": "array", "items": { "kind": "string" },
                "minLength": 1, "maxLength": 3 })
    );
    let o = object(vec![("a", string()), ("b", optional(number()))]);
    assert_eq!(
        o.description().unwrap(),
        json!({ "kind": "object", "fields": {
            "a": { "kind": "string" },
            "b": { "kind": "optional", "inner": { "kind": "number" } } } })
    );
    let u = union(vec![literal(json!("a")), null()]);
    assert_eq!(
        u.description().unwrap(),
        json!({ "kind": "union", "branches": [
            { "kind": "literal", "value": "a" }, { "kind": "null" } ] })
    );
    assert_eq!(
        reference("authors").unwrap().description().unwrap(),
        json!({ "kind": "reference", "collection": "authors" })
    );
    assert_eq!(
        file(FileOptions::default()).unwrap().description().unwrap(),
        json!({ "kind": "file" })
    );
}

// 1.7: an undescribed part costs the whole composite its description.
#[test]
fn vector_1_7_undescribed_composites() {
    let hidden = undescribed(string());
    assert_eq!(hidden.description(), None);
    assert!(!hidden.is_described());
    for composite in [
        optional(undescribed(string())),
        array(undescribed(string())),
        object(vec![("a", undescribed(string()))]),
        union(vec![string(), undescribed(number())]),
    ] {
        assert_eq!(composite.description(), None);
        assert_eq!(composite.json_schema(), None);
        assert!(!composite.is_described());
    }
    // Validation itself is unchanged.
    assert!(validate(&hidden, &json!("x")).is_ok());
    assert_eq!(codes(validate(&hidden, &json!(1))), ["not_a_string"]);
    assert!(object(vec![("a", string())]).is_described());
}

// 1.8: catalog rendering; missing params leave the placeholder.
#[test]
fn vector_1_8_message_catalog() {
    let mut params = Map::new();
    params.insert("field".to_string(), json!("name"));
    assert_eq!(
        validation_message("required", &params).unwrap(),
        "name is required"
    );
    assert_eq!(
        validation_message("required", &Map::new()).unwrap(),
        "{field} is required"
    );
    assert_eq!(validation_message("no_such_code", &params), None);
    assert_eq!(VALIDATION_MESSAGE_CODES.len(), 30);
    for code in VALIDATION_MESSAGE_CODES {
        let template = message_template(code).unwrap();
        assert!(!template.ends_with('.'), "{code}: {template}");
    }
    // Every catalog code renders with a field param, no placeholder left
    // except the ones needing their own params.
    assert_eq!(
        validation_message("invalid_file_type", &{
            let mut p = params.clone();
            p.insert("types".to_string(), json!(["text/plain", "image/png"]));
            p
        })
        .unwrap(),
        "name must be a file of one of these types: text/plain, image/png"
    );
}

// 1.9 / 1.10: email acceptance, rejection, pass-through.
#[test]
fn vector_1_9_1_10_email() {
    for good in [
        "Ren+shop@Corner-Shop.Example",
        "れん@例え.テスト",
        &format!("{}@example.com", "a".repeat(64)),
        &format!("a@{}.com", "b".repeat(63)),
    ] {
        assert_eq!(validate(&email(), &json!(good)).unwrap(), json!(good));
    }
    for bad in [
        "ren@example",
        "ren@example.c",
        "ren@-example.com",
        "\"ren shop\"@example.com",
        "ren@[127.0.0.1]",
        &format!("{}@example.com", "a".repeat(65)),
        &format!("a@{}.com", "b".repeat(64)),
        " ren@example.com",
        "ren@example.com ",
        "ren..x@example.com",
        ".ren@example.com",
        "ren@example..com",
        "ren@exam_ple.com",
        "ren@example.c0m",
    ] {
        assert_eq!(
            codes(validate(&email(), &json!(bad))),
            ["invalid_email"],
            "{bad}"
        );
    }
    // Whole-address limit: 254 characters.
    let long_domain = format!("{}.{}", "b".repeat(63), "c".repeat(63));
    let at_limit = format!("{}@{}.com", "a".repeat(64), long_domain);
    assert_eq!(at_limit.chars().count(), 64 + 1 + 127 + 4);
    assert!(validate(&email(), &json!(at_limit)).is_ok());
    let over = format!("{}@{}x.com", "a".repeat(64), "b".repeat(185));
    assert!(over.chars().count() > 254);
    assert_eq!(codes(validate(&email(), &json!(over))), ["invalid_email"]);
}

// 1.11 / 1.12: date acceptance and rejection.
#[test]
fn vector_1_11_1_12_date() {
    for good in ["2024-02-29", "2000-02-29", "0001-01-01", "9999-12-31"] {
        assert_eq!(validate(&date(), &json!(good)).unwrap(), json!(good));
    }
    for bad in [
        "1900-02-29",
        "0000-01-01",
        "2027-04-31",
        "2027-1-09",
        "2027-01-09T00:00:00Z",
        "2027-00-10",
        "2027-01-00",
    ] {
        assert_eq!(codes(validate(&date(), &json!(bad))), ["invalid_date"]);
    }
}

// 1.13 / 1.14: coerce reading rules.
#[test]
fn vector_1_13_1_14_coerce() {
    assert_eq!(
        validate(&coerce_number(), &json!(" 2.5 ")).unwrap(),
        json!(2.5)
    );
    for bad in ["", " ", "Infinity", "-Infinity", "NaN", "1_000", "0x10"] {
        assert_eq!(
            codes(validate(&coerce_number(), &json!(bad))),
            ["not_a_number"],
            "{bad:?}"
        );
    }
    assert_eq!(
        codes(validate(&coerce_number(), &json!(2))),
        ["not_a_string"]
    );
    assert_eq!(
        validate(&coerce_boolean(), &json!("on")).unwrap(),
        json!(true)
    );
    assert_eq!(
        validate(&coerce_boolean(), &json!(" off ")).unwrap(),
        json!(false)
    );
    for bad in ["TRUE", "1", "0", "yes", ""] {
        assert_eq!(
            codes(validate(&coerce_boolean(), &json!(bad))),
            ["not_a_boolean"],
            "{bad:?}"
        );
    }
    assert_eq!(
        codes(validate(&coerce_boolean(), &json!(true))),
        ["not_a_string"]
    );
}

// 1.15: __proto__ is an ordinary field.
#[test]
fn vector_1_15_proto_field() {
    let schema = object(vec![("__proto__", string()), ("constructor", number())]);
    let value = validate(&schema, &json!({ "__proto__": "kept", "constructor": 1 })).unwrap();
    let text = serde_json::to_string(&value).unwrap();
    assert!(text.contains("\"__proto__\":\"kept\""), "{text}");
    assert_eq!(value["__proto__"], json!("kept"));
    assert!(schema.description().unwrap()["fields"]["__proto__"].is_object());
}

// 1.16: declarations are snapshots.
#[test]
fn vector_1_16_snapshot() {
    let mut types = vec!["text/plain".to_string()];
    let options = FileOptions {
        max_size: Some(10),
        types: Some(types.clone()),
    };
    let schema = file(options).unwrap();
    types.push("image/png".to_string());
    assert_eq!(
        codes(validate(&schema, &upload("a.png", "image/png", 1))),
        ["invalid_file_type"]
    );
    let mut branches = vec![literal(json!("a"))];
    let schema = union(branches.clone());
    branches.push(literal(json!("b")));
    assert_eq!(codes(validate(&schema, &json!("b"))), ["no_union_match"]);
    // Mutating a returned description does not reach the schema.
    let mut described = string().description().unwrap();
    described["kind"] = json!("number");
    assert_eq!(string().description().unwrap(), json!({ "kind": "string" }));
}
