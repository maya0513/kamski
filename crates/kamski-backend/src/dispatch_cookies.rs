//! Requirement `setCookies` handling (spec A-01/A-07): renewal and
//! clearing cookies a requirement resolved with attach to the
//! response ahead of the handler's own cookies.

use kamski_core::Response;
use kamski_validation::Value;

/// The `setCookies` a resolved requirement value carries, if any.
/// The key is reserved: a session requirement puts its sliding
/// renewal cookies there (spec A-01), and any other shape under the
/// key breaks the requirement contract.
pub(crate) fn resolved_set_cookies(value: &Value) -> Result<Vec<String>, String> {
    let Some(cookies) = value.get("setCookies") else {
        return Ok(Vec::new());
    };
    let Some(cookies) = cookies.as_array() else {
        return Err(
            "resolved with a setCookies value that is not an array of cookie strings;              resolve with setCookies as an array of Set-Cookie values, or omit the key"
                .to_string(),
        );
    };
    let mut out = Vec::with_capacity(cookies.len());
    for cookie in cookies {
        match cookie.as_str() {
            Some(cookie) if !cookie.chars().any(|c| c.is_control() && c != '\t') => {
                out.push(cookie.to_string());
            }
            _ => {
                return Err(
                    "resolved with a setCookies entry that is not a cookie string                      without control characters"
                        .to_string(),
                );
            }
        }
    }
    Ok(out)
}

/// Attach requirement cookies ahead of any `set-cookie` headers the
/// response already carries, so a renewal precedes the handler's
/// clearing cookie (spec A-07). Exact duplicates attach once.
pub(crate) fn attach_set_cookies(mut response: Response, set_cookies: &[String]) -> Response {
    let fresh: Vec<(String, String)> = set_cookies
        .iter()
        .filter(|cookie| {
            !response
                .headers
                .iter()
                .any(|(name, value)| name.eq_ignore_ascii_case("set-cookie") && value == *cookie)
        })
        .map(|cookie| ("set-cookie".to_string(), cookie.clone()))
        .collect();
    if fresh.is_empty() {
        return response;
    }
    let position = response
        .headers
        .iter()
        .position(|(name, _)| name.eq_ignore_ascii_case("set-cookie"))
        .unwrap_or(response.headers.len());
    for (offset, header) in fresh.into_iter().enumerate() {
        response.headers.insert(position + offset, header);
    }
    response
}
