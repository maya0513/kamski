use kamski_frontend::{
    Attr, Decoded, Element, Html, MAX_SERIALIZE_DEPTH, decode_props, el, encode_tagged,
    encode_value, escape_attr, escape_text, escape_xml, fragment,
};
use serde_json::{Value, json};

#[test]
fn escaping_rules() {
    assert_eq!(escape_text("<a href=\"x\">&"), "&lt;a href=\"x\"&gt;&amp;");
    assert_eq!(
        escape_attr("<a href=\"x\">&"),
        "&lt;a href=&quot;x&quot;&gt;&amp;"
    );
    // XML drops forbidden control characters, then escapes quotes.
    assert_eq!(
        escape_xml("<a>\u{1}\u{b}'\"&"),
        "&lt;a&gt;&apos;&quot;&amp;"
    );
    assert_eq!(escape_xml("a\tb\nc"), "a\tb\nc");
}

#[test]
fn element_builder_escapes_and_handles_void_and_boolean() {
    let html = Element::new("div")
        .attr("class", "a\"b")
        .bool_attr("hidden", true)
        .bool_attr("data-off", false)
        .child(Html::text("<hi>"))
        .build()
        .unwrap();
    assert_eq!(
        html.as_str(),
        "<div class=\"a&quot;b\" hidden>&lt;hi&gt;</div>"
    );

    let img = el(
        "img",
        vec![Attr::new("src", "/x.png"), Attr::new("alt", "x & y")],
        vec![],
    )
    .unwrap();
    assert_eq!(img.as_str(), "<img src=\"/x.png\" alt=\"x &amp; y\">");

    let input = Element::new("input")
        .attr("type", "checkbox")
        .bool_attr("checked", true)
        .build()
        .unwrap();
    assert_eq!(input.as_str(), "<input type=\"checkbox\" checked>");
}

#[test]
fn element_declaration_errors() {
    assert!(Element::new("DIV").build().is_err());
    assert!(Element::new("1div").build().is_err());
    assert!(Element::new("br").text("x").build().is_err());
    assert!(
        Element::new("div")
            .attr("class", "a")
            .attr("class", "b")
            .build()
            .is_err()
    );
    assert!(Element::new("div").attr("on click", "x").build().is_err());
    // Inline event handlers are refused.
    assert!(
        Element::new("button")
            .attr("onclick", "evil()")
            .build()
            .is_err()
    );
    // Custom elements and data/aria attributes are fine.
    assert!(
        Element::new("my-widget")
            .attr("data-count", "1")
            .attr("aria-label", "w")
            .build()
            .is_ok()
    );
}

#[test]
fn fragment_and_raw_trusted() {
    let html = fragment([Html::text("a<b"), Html::raw_trusted("<b>c</b>")]);
    assert_eq!(html.as_str(), "a&lt;b<b>c</b>");
}

#[test]
fn serializer_roundtrip_plain_json() {
    let value = json!({"name": "ren", "tags": ["a", "b"], "n": 1.5, "ok": true, "nil": null});
    let encoded = encode_value(&value).unwrap();
    assert_eq!(decode_props(&encoded).unwrap(), Decoded::Json(value));
}

#[test]
fn serializer_escapes_script_breakout_and_line_separators() {
    let value = json!({"x": "</script><script>alert(1)</script>", "y": "a\u{2028}b\u{2029}c&d"});
    let encoded = encode_value(&value).unwrap();
    assert!(!encoded.contains("</script>"));
    assert!(!encoded.contains('<'));
    assert!(!encoded.contains('\u{2028}'));
    assert!(!encoded.contains('\u{2029}'));
    assert_eq!(decode_props(&encoded).unwrap(), Decoded::Json(value));
}

#[test]
fn serializer_reserved_key_and_proto_roundtrip() {
    let value = json!({"$kamski": "date", "value": "not a tag", "__proto__": {"polluted": false}});
    let encoded = encode_value(&value).unwrap();
    assert_eq!(decode_props(&encoded).unwrap(), Decoded::Json(value));

    let nested = json!({"items": [{"$kamski": 1}]});
    let encoded = encode_value(&nested).unwrap();
    assert_eq!(decode_props(&encoded).unwrap(), Decoded::Json(nested));
}

#[test]
fn serializer_tagged_forms() {
    let encoded = encode_tagged("date", &json!("2026-12-28T00:00:00Z")).unwrap();
    assert_eq!(
        decode_props(&encoded).unwrap(),
        Decoded::Tagged {
            tag: "date".to_string(),
            value: json!("2026-12-28T00:00:00Z"),
        }
    );
    let encoded = encode_tagged("bigint", &json!("-12345678901234567890")).unwrap();
    assert!(matches!(
        decode_props(&encoded).unwrap(),
        Decoded::Tagged { tag, .. } if tag == "bigint"
    ));

    assert!(encode_tagged("regexp", &json!("x")).is_err());
    assert!(encode_tagged("bigint", &json!("12a")).is_err());
    assert!(encode_tagged("date", &json!(42)).is_err());
    // Unknown or malformed tags are rejected on decode.
    assert!(decode_props(r#"{"$kamski":"map","value":[]}"#).is_err());
    assert!(decode_props(r#"{"$kamski":"date"}"#).is_err());
    assert!(decode_props(r#"{"a":{"$kamski":"date","value":"2026-01-01"}}"#).is_err());
    assert!(decode_props("not json").is_err());
}

#[test]
fn serializer_depth_limit_boundary() {
    let mut value = json!(1);
    for _ in 0..MAX_SERIALIZE_DEPTH {
        value = Value::Array(vec![value]);
    }
    let encoded = encode_value(&value).unwrap();
    assert_eq!(
        decode_props(&encoded).unwrap(),
        Decoded::Json(value.clone())
    );

    let too_deep = Value::Array(vec![value]);
    assert!(encode_value(&too_deep).is_err());
    let text = serde_json::to_string(&too_deep).unwrap();
    assert!(decode_props(&text).is_err());
}

#[test]
fn xml_escape_keeps_spaces_and_tag_and_attr_name_edges() {
    assert_eq!(escape_xml("a b"), "a b");
    assert!(Element::new("div-").build().is_err());
    assert!(Element::new("my-widget").build().is_ok());
    assert!(Element::new("div").attr("_data", "x").build().is_ok());
    assert!(Element::new("div").attr("on", "x").build().is_ok());
    assert!(Element::new("div").attr("onx", "x").build().is_err());
}
