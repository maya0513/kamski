//! Declaration-time checks: status, placement rules (spec B-05), and
//! header declarations (B-06/B-09). CORS, webhook, and output-kind
//! checks live in `declare_more`. Every error names the endpoint, the
//! cause, and the fix.

use kamski_core::{DeclarationError, Method, RoutePattern};
use kamski_validation::Schema;

use crate::declare_headers::check_response_headers;
use crate::types::{DeclaredError, Output};

pub(crate) fn fail(label: &str, message: String) -> DeclarationError {
    DeclarationError(format!("endpoint {label}: {message}"))
}

pub(crate) fn valid_header_name(name: &str) -> bool {
    !name.is_empty()
        && name.bytes().all(|b| {
            b.is_ascii_alphanumeric()
                || matches!(
                    b,
                    b'!' | b'#'
                        | b'$'
                        | b'%'
                        | b'&'
                        | b'\''
                        | b'*'
                        | b'+'
                        | b'-'
                        | b'.'
                        | b'^'
                        | b'_'
                        | b'`'
                        | b'|'
                        | b'~'
                )
        })
}

pub(crate) fn check_status(
    label: &str,
    method: Method,
    output: &Output,
    declared: Option<u16>,
) -> Result<u16, DeclarationError> {
    if declared == Some(205) {
        return Err(fail(
            label,
            "status 205 is not allowed; declare a status that describes the response body".into(),
        ));
    }
    match output {
        Output::NoContent => {
            let expected = if method == Method::Head { 200 } else { 204 };
            match declared {
                None => Ok(expected),
                Some(status) if status == expected => Ok(status),
                Some(status) => Err(fail(
                    label,
                    format!(
                        "a no-content output answers {expected}, not the declared status \
                         {status}; remove the status declaration or declare an output schema"
                    ),
                )),
            }
        }
        Output::Socket(_) => {
            if let Some(status) = declared {
                return Err(fail(
                    label,
                    format!(
                        "a socket output declares no status (the upgrade answers 101), \
                         not the declared status {status}; remove the status declaration"
                    ),
                ));
            }
            Ok(101)
        }
        Output::Sse(_) => match declared {
            None | Some(200) => Ok(200),
            Some(status) => Err(fail(
                label,
                format!(
                    "an SSE output answers 200, not the declared status {status}; \
                     remove the status declaration"
                ),
            )),
        },
        Output::Schema(_) | Output::Raw(_) | Output::Csv(_) => {
            if method == Method::Head {
                return Err(fail(
                    label,
                    format!(
                        "a HEAD endpoint cannot declare a {} body output; declare a \
                         no-content output instead",
                        output.kind_name()
                    ),
                ));
            }
            let status = declared.unwrap_or(200);
            if status == 204 {
                return Err(fail(
                    label,
                    "status 204 carries no body but a body output is declared; declare \
                     a no-content output instead"
                        .into(),
                ));
            }
            if !(100..=599).contains(&status) {
                return Err(fail(
                    label,
                    format!(
                        "status {status} is not an HTTP status code; declare a status \
                         from 100 to 599"
                    ),
                ));
            }
            Ok(status)
        }
    }
}

pub(crate) fn check_errors(
    label: &str,
    status: u16,
    errors: &[DeclaredError],
) -> Result<(), DeclarationError> {
    let mut seen = Vec::new();
    for error in errors {
        if error.status == status {
            return Err(fail(
                label,
                format!(
                    "declared error status {} is also the success status; give the \
                     error response its own status so the two cannot be confused",
                    error.status
                ),
            ));
        }
        if !(400..=599).contains(&error.status) {
            return Err(fail(
                label,
                format!(
                    "declared error status {} is not an error status; declare an \
                     error response with a status from 400 to 599",
                    error.status
                ),
            ));
        }
        if seen.contains(&error.status) {
            return Err(fail(
                label,
                format!(
                    "declared error status {} is declared twice; keep one schema \
                     per error status",
                    error.status
                ),
            ));
        }
        seen.push(error.status);
        check_placement(
            label,
            "declared error output",
            &error.schema,
            Placement::Output,
        )?;
        check_response_headers(
            label,
            &format!("declared error {}", error.status),
            &error.headers,
        )?;
    }
    Ok(())
}

/// Where a schema sits, for the placement rules of spec B-05.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Placement {
    /// params/query/headers: strings arrive, coerce is welcome.
    StringInput,
    JsonBody,
    MultipartBody,
    FormBody,
    Output,
}

pub(crate) fn check_placement(
    label: &str,
    position: &str,
    schema: &Schema,
    placement: Placement,
) -> Result<(), DeclarationError> {
    if placement != Placement::MultipartBody && schema.contains_file() {
        return Err(fail(
            label,
            format!(
                "{position} contains a file schema, but files only arrive in a \
                 multipart body; move the file field into a multipart body \
                 declaration or change the schema"
            ),
        ));
    }
    let coerce_allowed = matches!(
        placement,
        Placement::StringInput | Placement::MultipartBody | Placement::FormBody
    );
    if !coerce_allowed && schema.contains_coerce() {
        return Err(fail(
            label,
            format!(
                "{position} contains a coerce schema, but coerce only converts the \
                 strings that params, query, headers, and form bodies deliver; \
                 declare the converted type in {position} instead"
            ),
        ));
    }
    if placement != Placement::MultipartBody && !schema.is_described() {
        return Err(fail(
            label,
            format!(
                "{position} contains a schema without a description, so the \
                 framework cannot check its placement or generate its contract; \
                 declare it with described schemas (only a multipart body accepts \
                 undescribed schemas)"
            ),
        ));
    }
    Ok(())
}

pub(crate) fn check_params(
    label: &str,
    pattern: &RoutePattern,
    params: Option<&Schema>,
) -> Result<(), DeclarationError> {
    let single: Vec<String> = pattern
        .param_names()
        .iter()
        .map(|n| n.to_string())
        .collect();
    let rest: Vec<String> = pattern.rest_names().iter().map(|n| n.to_string()).collect();
    let expected: Vec<&String> = single.iter().chain(rest.iter()).collect();
    let Some(params) = params else {
        if expected.is_empty() {
            return Ok(());
        }
        return Err(fail(
            label,
            format!(
                "input.params is not declared but the path binds {}; declare an \
                 object schema with one field per path parameter",
                join_names(&expected)
            ),
        ));
    };
    let Schema::Object(fields) = params else {
        return Err(fail(
            label,
            "input.params must be an object schema with one field per path \
             parameter; declare it with object(...)"
                .into(),
        ));
    };
    let declared: Vec<&String> = fields.iter().map(|(name, _)| name).collect();
    let missing: Vec<&String> = expected
        .iter()
        .filter(|name| !declared.contains(name))
        .copied()
        .collect();
    let extra: Vec<&String> = declared
        .iter()
        .filter(|name| !expected.contains(name))
        .copied()
        .collect();
    if !missing.is_empty() || !extra.is_empty() {
        return Err(fail(
            label,
            format!(
                "input.params does not match the path parameters (missing: {}; \
                 extra: {}); declare exactly the parameters the path binds",
                join_names(&missing),
                join_names(&extra)
            ),
        ));
    }
    for (name, schema) in fields {
        if single.contains(name) && !schema.is_string_like() {
            return Err(fail(
                label,
                format!(
                    "input.params.{name} must be a string-like schema (a string, a \
                     coerced value, a literal, or a union of those) because a path \
                     parameter arrives as one segment string; change the field schema"
                ),
            ));
        }
        if rest.contains(name) && !schema.is_string_array() {
            return Err(fail(
                label,
                format!(
                    "input.params.{name} must be an array of segment strings because \
                     a rest parameter binds the remaining segments; declare it as an \
                     array of a string-like schema"
                ),
            ));
        }
    }
    check_placement(label, "input.params", params, Placement::StringInput)
}

fn join_names(names: &[&String]) -> String {
    if names.is_empty() {
        "none".to_string()
    } else {
        names
            .iter()
            .map(|name| name.as_str())
            .collect::<Vec<_>>()
            .join(", ")
    }
}
