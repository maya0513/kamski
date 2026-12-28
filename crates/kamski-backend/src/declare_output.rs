//! Output-kind declaration checks (spec B-13..B-16).

use kamski_core::{DeclarationError, Method};

use crate::declare::{Placement, check_placement, fail};
use crate::types::Output;

pub(crate) fn check_output(
    label: &str,
    method: Method,
    output: &Output,
    has_body: bool,
) -> Result<(), DeclarationError> {
    match output {
        Output::Schema(schema) => check_placement(label, "output", schema, Placement::Output),
        Output::NoContent => Ok(()),
        Output::Raw(media_types) => {
            if media_types.is_empty() {
                return Err(fail(
                    label,
                    "a raw output declares no media type; declare the media types \
                     the handler may answer with, such as \"text/plain\""
                        .into(),
                ));
            }
            for media_type in media_types {
                crate::body::parse_media_type(media_type).map_err(|cause| {
                    fail(
                        label,
                        format!(
                            "raw output media type {media_type:?} {cause}; declare a \
                             media type such as \"text/plain; charset=utf-8\""
                        ),
                    )
                })?;
            }
            Ok(())
        }
        Output::Csv(csv) => check_csv(label, csv),
        Output::Sse(sse) => check_sse(label, method, sse),
        Output::Socket(socket) => {
            if method != Method::Get {
                return Err(fail(
                    label,
                    "a socket output is declared on a GET endpoint only, because \
                     the upgrade request is a GET; change the method to GET"
                        .into(),
                ));
            }
            if has_body {
                return Err(fail(
                    label,
                    "a socket endpoint declares no request body; remove the body \
                     declaration and validate messages with the socket schemas"
                        .into(),
                ));
            }
            check_placement(
                label,
                "socket client message",
                &socket.client_messages,
                Placement::Output,
            )?;
            check_placement(
                label,
                "socket server message",
                &socket.server_messages,
                Placement::Output,
            )
        }
    }
}

fn check_csv(label: &str, csv: &crate::types::CsvOutput) -> Result<(), DeclarationError> {
    if csv.columns.is_empty() {
        return Err(fail(
            label,
            "a CSV output declares no columns; declare at least one column".into(),
        ));
    }
    let mut seen: Vec<&str> = Vec::new();
    for column in &csv.columns {
        if column.name.is_empty() || column.name.contains(['\r', '\n']) {
            return Err(fail(
                label,
                format!(
                    "CSV column name {:?} is empty or carries a line break; \
                     name each column for the header row",
                    column.name
                ),
            ));
        }
        if seen.contains(&column.name.as_str()) {
            return Err(fail(
                label,
                format!(
                    "CSV column {:?} is declared twice; keep one column per name",
                    column.name
                ),
            ));
        }
        seen.push(&column.name);
    }
    if csv.filename.is_empty()
        || csv.filename.contains(['/', '\\', '"'])
        || csv.filename.chars().any(char::is_control)
    {
        return Err(fail(
            label,
            format!(
                "CSV filename {:?} is empty or carries a path separator, quote, \
                 or control character; declare a plain file name such as \
                 \"report.csv\"",
                csv.filename
            ),
        ));
    }
    Ok(())
}

fn check_sse(
    label: &str,
    method: Method,
    sse: &crate::types::SseOutput,
) -> Result<(), DeclarationError> {
    if method != Method::Get {
        return Err(fail(
            label,
            "an SSE output is declared on a GET endpoint only; change the \
             method to GET"
                .into(),
        ));
    }
    if sse.events.is_empty() {
        return Err(fail(
            label,
            "an SSE output declares no events; declare at least one event \
             name with its payload schema"
                .into(),
        ));
    }
    let mut seen: Vec<&str> = Vec::new();
    for (name, schema) in &sse.events {
        if name == "error" {
            return Err(fail(
                label,
                "SSE event name \"error\" is reserved for stream failures; \
                 declare its payload as the error schema instead"
                    .into(),
            ));
        }
        if name.is_empty() || name.chars().any(|c| c.is_control() || c.is_whitespace()) {
            return Err(fail(
                label,
                format!(
                    "SSE event name {name:?} is empty or carries whitespace \
                     or a control character; name events with one token"
                ),
            ));
        }
        if seen.contains(&name.as_str()) {
            return Err(fail(
                label,
                format!("SSE event {name:?} is declared twice; keep one schema"),
            ));
        }
        seen.push(name);
        check_placement(
            label,
            &format!("SSE event {name:?} payload"),
            schema,
            Placement::Output,
        )?;
    }
    if let Some(schema) = &sse.error_schema {
        check_placement(label, "SSE error payload", schema, Placement::Output)?;
    }
    Ok(())
}
