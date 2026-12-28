use kamski_core::{DeclarationError, Method, RoutePattern};
use kamski_validation::Schema;

use crate::Output;

pub(crate) fn check_status(
    label: &str,
    method: Method,
    output: &Output,
    declared: Option<u16>,
) -> Result<u16, DeclarationError> {
    let fail = |message: String| DeclarationError(format!("endpoint {label}: {message}"));
    if declared == Some(205) {
        return Err(fail(
            "status 205 is not allowed; declare a status that describes the response body".into(),
        ));
    }
    match output {
        Output::NoContent => {
            let expected = if method == Method::Head { 200 } else { 204 };
            match declared {
                None => Ok(expected),
                Some(status) if status == expected => Ok(status),
                Some(status) => Err(fail(format!(
                    "a no-content output answers {expected}, not the declared status {status}; \
                     remove the status declaration or declare an output schema"
                ))),
            }
        }
        Output::Schema(_) => {
            if method == Method::Head {
                return Err(fail(
                    "a HEAD endpoint cannot declare a body output; declare a no-content \
                     output instead"
                        .into(),
                ));
            }
            let status = declared.unwrap_or(200);
            if status == 204 {
                return Err(fail(
                    "status 204 carries no body but an output schema is declared; declare \
                     a no-content output instead"
                        .into(),
                ));
            }
            if !(100..=599).contains(&status) {
                return Err(fail(format!(
                    "status {status} is not an HTTP status code; declare a status from \
                     100 to 599"
                )));
            }
            Ok(status)
        }
    }
}

pub(crate) fn check_errors(
    label: &str,
    status: u16,
    errors: &[(u16, Schema)],
) -> Result<(), DeclarationError> {
    let fail = |message: String| DeclarationError(format!("endpoint {label}: {message}"));
    let mut seen = Vec::new();
    for (error_status, _) in errors {
        if *error_status == status {
            return Err(fail(format!(
                "declared error status {error_status} is also the success status; give the \
                 error response its own status so the two cannot be confused"
            )));
        }
        if !(400..=599).contains(error_status) {
            return Err(fail(format!(
                "declared error status {error_status} is not an error status; declare an \
                 error response with a status from 400 to 599"
            )));
        }
        if seen.contains(error_status) {
            return Err(fail(format!(
                "declared error status {error_status} is declared twice; keep one schema \
                 per error status"
            )));
        }
        seen.push(*error_status);
    }
    Ok(())
}

pub(crate) fn check_params(
    label: &str,
    pattern: &RoutePattern,
    params: Option<&Schema>,
) -> Result<(), DeclarationError> {
    let fail = |message: String| DeclarationError(format!("endpoint {label}: {message}"));
    let single: Vec<String> = pattern
        .param_names()
        .iter()
        .map(|name| name.to_string())
        .collect();
    let rest: Vec<String> = pattern
        .rest_names()
        .iter()
        .map(|name| name.to_string())
        .collect();
    let expected: Vec<&String> = single.iter().chain(rest.iter()).collect();

    let Some(params) = params else {
        if expected.is_empty() {
            return Ok(());
        }
        return Err(fail(format!(
            "input.params is not declared but the path binds {}; declare an object schema \
             with one field per path parameter",
            join_names(&expected)
        )));
    };
    let Schema::Object(fields) = params else {
        return Err(fail(
            "input.params must be an object schema with one field per path parameter; \
             declare it with object(...)"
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
        return Err(fail(format!(
            "input.params does not match the path parameters (missing: {}; extra: {}); \
             declare exactly the parameters the path binds",
            join_names(&missing),
            join_names(&extra)
        )));
    }
    for (name, schema) in fields {
        if single.contains(name) && !schema.is_string_like() {
            return Err(fail(format!(
                "input.params.{name} must be a string-like schema (a string, a coerced \
                 value, a literal, or a union of those) because a path parameter arrives \
                 as one segment string; change the field schema"
            )));
        }
        if rest.contains(name) && !schema.is_string_array() {
            return Err(fail(format!(
                "input.params.{name} must be an array of segment strings because a rest \
                 parameter binds the remaining segments; declare it as an array of a \
                 string-like schema"
            )));
        }
    }
    Ok(())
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
