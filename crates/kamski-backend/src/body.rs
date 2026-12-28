//! Request-body reading: media-type strictness, multipart and form
//! parsing into the value shape validation expects (spec
//! B-07/B-11/B-24). A file part becomes the file object
//! `{name, type, size, bytes}`; `bytes` is the payload as an array of
//! byte numbers, the JSON-value form of the readable payload.

use kamski_validation::{Map, Schema, Value};
use serde_json::json;

/// A parsed media type: lowercase essence plus parameters.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct MediaType {
    pub essence: String,
    pub params: Vec<(String, String)>,
}

impl MediaType {
    pub fn param(&self, name: &str) -> Option<&str> {
        self.params
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    }
}

pub(crate) fn parse_media_type(raw: &str) -> Result<MediaType, String> {
    let mut parts = raw.split(';');
    let essence = parts.next().unwrap_or("").trim().to_ascii_lowercase();
    let (kind, subtype) = essence
        .split_once('/')
        .ok_or_else(|| "is not a media type".to_string())?;
    let token = |text: &str| {
        !text.is_empty()
            && text.bytes().all(|b| {
                b.is_ascii_alphanumeric()
                    || matches!(
                        b,
                        b'!' | b'#' | b'$' | b'&' | b'^' | b'_' | b'.' | b'+' | b'-'
                    )
            })
    };
    if !token(kind) || !token(subtype) {
        return Err("is not a media type".to_string());
    }
    let mut params = Vec::new();
    for part in parts {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        let Some((name, value)) = part.split_once('=') else {
            return Err(format!("parameter {part:?} has no value"));
        };
        let name = name.trim().to_ascii_lowercase();
        let mut value = value.trim().to_string();
        if value.len() >= 2 && value.starts_with('"') && value.ends_with('"') {
            value = value[1..value.len() - 1]
                .replace("\\\"", "\"")
                .replace("\\\\", "\\");
        }
        if name.is_empty() || value.is_empty() {
            return Err(format!("parameter {part:?} is malformed"));
        }
        params.push((name, value));
    }
    Ok(MediaType { essence, params })
}

/// Whether a request content-type satisfies a body kind, strictly:
/// the essence must match and a declared charset must be UTF-8.
pub(crate) fn media_type_accepted(
    kind: crate::types::BodyKind,
    webhook_content_type: Option<&str>,
    header: Option<&str>,
) -> Option<MediaType> {
    use crate::types::BodyKind;
    let media = parse_media_type(header?).ok()?;
    if let Some(charset) = media.param("charset")
        && !charset.eq_ignore_ascii_case("utf-8")
    {
        return None;
    }
    let accepted = match (kind, webhook_content_type) {
        (_, Some(declared)) => media.essence == declared,
        (BodyKind::Json, None) => {
            media.essence == "application/json" || media.essence.ends_with("+json")
        }
        (BodyKind::Multipart, None) => {
            media.essence == "multipart/form-data" && media.param("boundary").is_some()
        }
        (BodyKind::Form, None) => media.essence == "application/x-www-form-urlencoded",
        (BodyKind::Text, None) => media.essence == "text/plain",
    };
    accepted.then_some(media)
}

fn collects(schema: &Schema, key: &str) -> bool {
    schema
        .object_fields()
        .and_then(|fields| fields.iter().find(|(name, _)| name == key))
        .is_some_and(|(_, field)| field.is_array_like())
}

fn insert_entry(object: &mut Map<String, Value>, schema: &Schema, key: String, value: Value) {
    if collects(schema, &key) {
        match object.get_mut(&key) {
            Some(Value::Array(items)) => items.push(value),
            _ => {
                object.insert(key, Value::Array(vec![value]));
            }
        }
    } else if !object.contains_key(&key) {
        object.insert(key, value);
    }
}

fn percent_decode_strict(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => out.push(b' '),
            b'%' => {
                let hex = raw.get(index + 1..index + 3)?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                index += 2;
            }
            byte => out.push(byte),
        }
        index += 1;
    }
    String::from_utf8(out).ok()
}

/// Parse an `application/x-www-form-urlencoded` body (spec B-11/B-24):
/// array fields collect every entry, scalars keep the first.
pub(crate) fn parse_form(body: &[u8], schema: &Schema) -> Option<Value> {
    let text = std::str::from_utf8(body).ok()?;
    let mut object = Map::new();
    for pair in text.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (key, value) = match pair.split_once('=') {
            Some((key, value)) => (key, value),
            None => (pair, ""),
        };
        let key = percent_decode_strict(key)?;
        let value = percent_decode_strict(value)?;
        insert_entry(&mut object, schema, key, Value::String(value));
    }
    Some(Value::Object(object))
}

struct Part<'a> {
    name: String,
    filename: Option<String>,
    content_type: Option<String>,
    content: &'a [u8],
}

fn disposition_param(disposition: &str, wanted: &str) -> Option<String> {
    for part in disposition.split(';').skip(1) {
        let Some((name, value)) = part.split_once('=') else {
            continue;
        };
        if name.trim().eq_ignore_ascii_case(wanted) {
            let value = value.trim();
            let value = value
                .strip_prefix('"')
                .and_then(|v| v.strip_suffix('"'))
                .unwrap_or(value);
            return Some(value.replace("\\\"", "\"").replace("\\\\", "\\"));
        }
    }
    None
}

fn parse_part<'a>(raw: &'a [u8]) -> Option<Part<'a>> {
    let split = find_subslice(raw, b"\r\n\r\n")
        .map(|i| (i, i + 4))
        .or_else(|| find_subslice(raw, b"\n\n").map(|i| (i, i + 2)))?;
    let headers = std::str::from_utf8(&raw[..split.0]).ok()?;
    let mut disposition = None;
    let mut content_type = None;
    for line in headers.lines() {
        let (name, value) = line.split_once(':')?;
        match name.trim().to_ascii_lowercase().as_str() {
            "content-disposition" => disposition = Some(value.trim().to_string()),
            "content-type" => content_type = Some(value.trim().to_string()),
            _ => {}
        }
    }
    let disposition = disposition?;
    if !disposition
        .split(';')
        .next()
        .is_some_and(|kind| kind.trim().eq_ignore_ascii_case("form-data"))
    {
        return None;
    }
    let name = disposition_param(&disposition, "name")?;
    if name.is_empty() {
        return None;
    }
    Some(Part {
        name,
        filename: disposition_param(&disposition, "filename"),
        content_type,
        content: &raw[split.1..],
    })
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

/// Parse a `multipart/form-data` body (spec B-11). Text fields arrive
/// as strings, file parts as the file object; array fields collect
/// every entry and scalars keep the first. A file part with an empty
/// filename is the browser's "no file chosen" and is omitted, so an
/// optional file field stays absent. Any structural defect makes the
/// whole body invalid form data.
pub(crate) fn parse_multipart(body: &[u8], boundary: &str, schema: &Schema) -> Option<Value> {
    if boundary.is_empty() || boundary.len() > 70 {
        return None;
    }
    let delimiter = format!("--{boundary}").into_bytes();
    let mut object = Map::new();
    let mut cursor = find_subslice(body, &delimiter)?;
    let closed;
    loop {
        let after = cursor + delimiter.len();
        if body[after..].starts_with(b"--") {
            closed = true;
            break;
        }
        let part_start = if body[after..].starts_with(b"\r\n") {
            after + 2
        } else if body[after..].starts_with(b"\n") {
            after + 1
        } else {
            return None;
        };
        // The part content ends at the CRLF before the next delimiter.
        let mut search = part_start;
        let (part_end, next) = loop {
            let found = find_subslice(&body[search..], &delimiter)? + search;
            if found >= 2 && &body[found - 2..found] == b"\r\n" {
                break (found - 2, found);
            }
            if found >= 1 && body[found - 1] == b'\n' {
                break (found - 1, found);
            }
            search = found + delimiter.len();
        };
        let part = parse_part(&body[part_start..part_end])?;
        match &part.filename {
            Some(filename) if filename.is_empty() => {}
            Some(filename) => {
                let file = json!({
                    "name": filename,
                    "type": part
                        .content_type
                        .clone()
                        .unwrap_or_else(|| "application/octet-stream".to_string()),
                    "size": part.content.len(),
                    "bytes": part.content.iter().map(|b| json!(b)).collect::<Vec<_>>(),
                });
                insert_entry(&mut object, schema, part.name, file);
            }
            None => {
                let text = std::str::from_utf8(part.content).ok()?;
                insert_entry(
                    &mut object,
                    schema,
                    part.name,
                    Value::String(text.to_string()),
                );
            }
        }
        cursor = next;
    }
    closed.then_some(Value::Object(object))
}
