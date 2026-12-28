//! Input/response header declaration checks (spec B-06/B-09).

use kamski_core::DeclarationError;
use kamski_validation::Schema;

use crate::declare::{Placement, check_placement, fail, valid_header_name};
use crate::types::ResponseHeader;

const FRAMEWORK_HEADERS: [&str; 6] = [
    "content-length",
    "content-type",
    "set-cookie",
    "transfer-encoding",
    "vary",
    "x-request-id",
];

pub(crate) fn check_headers_schema(
    label: &str,
    headers: Option<&Schema>,
) -> Result<(), DeclarationError> {
    let Some(headers) = headers else {
        return Ok(());
    };
    let Schema::Object(fields) = headers else {
        return Err(fail(
            label,
            "input.headers must be an object schema with one field per header; \
             declare it with object(...)"
                .into(),
        ));
    };
    let mut seen: Vec<String> = Vec::new();
    for (name, _) in fields {
        if !valid_header_name(name) {
            return Err(fail(
                label,
                format!(
                    "input.headers field {name:?} is not a valid header name; \
                     declare headers by their wire name, such as \"if-match\""
                ),
            ));
        }
        let lower = name.to_ascii_lowercase();
        if seen.contains(&lower) {
            return Err(fail(
                label,
                format!(
                    "input.headers declares {lower:?} twice (header names match \
                     case-insensitively); keep one declaration"
                ),
            ));
        }
        seen.push(lower);
    }
    check_placement(label, "input.headers", headers, Placement::StringInput)
}

pub(crate) fn check_response_headers(
    label: &str,
    position: &str,
    headers: &[ResponseHeader],
) -> Result<(), DeclarationError> {
    let mut seen: Vec<&str> = Vec::new();
    for header in headers {
        if !valid_header_name(&header.name) {
            return Err(fail(
                label,
                format!(
                    "{position} header {:?} is not a valid header name; declare \
                     headers by their wire name, such as \"etag\"",
                    header.name
                ),
            ));
        }
        if FRAMEWORK_HEADERS.contains(&header.name.as_str())
            || header.name.starts_with("access-control-")
        {
            return Err(fail(
                label,
                format!(
                    "{position} header {:?} is owned by the framework and cannot \
                     be declared; remove the declaration and let the framework \
                     send its own value",
                    header.name
                ),
            ));
        }
        if seen.contains(&header.name.as_str()) {
            return Err(fail(
                label,
                format!(
                    "{position} header {:?} is declared twice; keep one declaration",
                    header.name
                ),
            ));
        }
        seen.push(&header.name);
        if !header.schema.is_string_like() || header.schema.accepts_undefined() {
            return Err(fail(
                label,
                format!(
                    "{position} header {:?} must declare a string-like schema \
                     because a header value arrives as one string; use required \
                     on the header declaration for presence, not an optional schema",
                    header.name
                ),
            ));
        }
        check_placement(
            label,
            &format!("{position} header {:?}", header.name),
            &header.schema,
            Placement::Output,
        )?;
    }
    Ok(())
}
