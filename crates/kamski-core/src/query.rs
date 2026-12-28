use crate::route::percent_decode;
use kamski_validation::{Map, Schema, Value};

fn decode_component(raw: &str) -> String {
    // In a query string '+' means space; %2B stays a literal plus because
    // percent-decoding runs after the '+' replacement.
    percent_decode(&raw.replace('+', " "))
}

/// Read a raw query string into an object value shaped by `schema` (spec
/// R-8): a key declared as an array (optionally or union wrapped) collects
/// every repeated value and wraps a single value in an array; any other
/// key keeps its first value. Keys absent from the schema are kept with
/// first-value semantics and stripped later by validation. An empty query
/// yields an empty object.
pub fn parse_query(query: &str, schema: &Schema) -> Value {
    let fields = schema.object_fields();
    let collects = |key: &str| -> bool {
        fields
            .and_then(|fields| fields.iter().find(|(name, _)| name == key))
            .is_some_and(|(_, field_schema)| field_schema.is_array_like())
    };
    let mut out = Map::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (raw_key, raw_value) = match pair.split_once('=') {
            Some((key, value)) => (key, value),
            None => (pair, ""),
        };
        let key = decode_component(raw_key);
        let value = Value::String(decode_component(raw_value));
        if collects(&key) {
            match out.get_mut(&key) {
                Some(Value::Array(items)) => items.push(value),
                _ => {
                    out.insert(key, Value::Array(vec![value]));
                }
            }
        } else if !out.contains_key(&key) {
            out.insert(key, value);
        }
    }
    Value::Object(out)
}
