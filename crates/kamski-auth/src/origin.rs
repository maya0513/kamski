//! CSRF origin check: the `Origin` header's authority must match the
//! request's authority (`Host` header) under the expected scheme.
//!
//! The decision table is fail-closed: anything missing, duplicated,
//! or malformed is rejected, as are scheme, host (including
//! subdomains), and effective-port differences. Host comparison is
//! case-insensitive and ignores one trailing dot; an omitted port
//! means the scheme's default port, and an explicit default port is
//! the same as omitted. An origin is not authentication; this check
//! only complements the CSRF token comparison.

use std::fmt;

use kamski_core::Request;

/// Whether the CSRF requirement also checks the request origin.
/// `Required` is the default; `Disabled` must be declared explicitly
/// (for example for a non-browser API that never sends `Origin`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum OriginCheck {
    #[default]
    Required,
    Disabled,
}

/// Why an origin check rejected the request. The requirement maps
/// every reason to the same 403 response; the distinction exists for
/// tests and logging, not for the client.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OriginRejection {
    MissingOrigin,
    DuplicateOrigin,
    MalformedOrigin,
    UnsupportedScheme,
    SchemeMismatch,
    MissingHost,
    DuplicateHost,
    MalformedHost,
    AuthorityMismatch,
}

impl fmt::Display for OriginRejection {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let text = match self {
            OriginRejection::MissingOrigin => "the request has no Origin header",
            OriginRejection::DuplicateOrigin => "the request has more than one Origin header",
            OriginRejection::MalformedOrigin => "the Origin header is not a serialized origin",
            OriginRejection::UnsupportedScheme => "the Origin scheme is not http or https",
            OriginRejection::SchemeMismatch => "the Origin scheme differs from the expected scheme",
            OriginRejection::MissingHost => "the request has no Host header",
            OriginRejection::DuplicateHost => "the request has more than one Host header",
            OriginRejection::MalformedHost => "the Host header is not a valid authority",
            OriginRejection::AuthorityMismatch => {
                "the Origin authority differs from the request authority"
            }
        };
        f.write_str(text)
    }
}

impl std::error::Error for OriginRejection {}

struct Authority {
    host: String,
    port: Option<u16>,
}

/// Check one `Origin` value against one `Host` value under
/// `expected_scheme` (`"http"` or `"https"`).
pub fn check_origin(
    origin: Option<&str>,
    host: Option<&str>,
    expected_scheme: &str,
) -> Result<(), OriginRejection> {
    let origin = origin.ok_or(OriginRejection::MissingOrigin)?;
    let (scheme, origin_authority) = parse_origin(origin)?;
    if scheme != expected_scheme {
        return Err(OriginRejection::SchemeMismatch);
    }
    let host = host.ok_or(OriginRejection::MissingHost)?;
    let host_authority = parse_authority(host.trim()).ok_or(OriginRejection::MalformedHost)?;
    let origin_port = origin_authority
        .port
        .unwrap_or_else(|| default_port(&scheme));
    let host_port = host_authority
        .port
        .unwrap_or_else(|| default_port(expected_scheme));
    if origin_authority.host != host_authority.host || origin_port != host_port {
        return Err(OriginRejection::AuthorityMismatch);
    }
    Ok(())
}

/// Check a request's `Origin` and `Host` headers, rejecting
/// duplicates of either.
pub fn check_request_origin(req: &Request, expected_scheme: &str) -> Result<(), OriginRejection> {
    let origins = req.headers_all("origin");
    let hosts = req.headers_all("host");
    if origins.len() > 1 {
        return Err(OriginRejection::DuplicateOrigin);
    }
    if hosts.len() > 1 {
        return Err(OriginRejection::DuplicateHost);
    }
    check_origin(
        origins.first().copied(),
        hosts.first().copied(),
        expected_scheme,
    )
}

fn default_port(scheme: &str) -> u16 {
    if scheme == "https" { 443 } else { 80 }
}

fn parse_origin(origin: &str) -> Result<(String, Authority), OriginRejection> {
    let origin = origin.trim();
    if origin.is_empty() || origin == "null" {
        return Err(OriginRejection::MalformedOrigin);
    }
    let (scheme, rest) = origin
        .split_once("://")
        .ok_or(OriginRejection::MalformedOrigin)?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(OriginRejection::UnsupportedScheme);
    }
    // A serialized origin is scheme + authority, with at most one
    // trailing slash. Userinfo, paths, queries, and fragments are
    // not origins.
    let authority = rest.strip_suffix('/').unwrap_or(rest);
    if authority.contains(['/', '?', '#', '@']) {
        return Err(OriginRejection::MalformedOrigin);
    }
    let authority = parse_authority(authority).ok_or(OriginRejection::MalformedOrigin)?;
    Ok((scheme, authority))
}

fn parse_authority(authority: &str) -> Option<Authority> {
    if authority.is_empty()
        || authority
            .bytes()
            .any(|b| b <= b' ' || b == 0x7f || b == b'%')
    {
        return None;
    }
    let (host, port) = if let Some(rest) = authority.strip_prefix('[') {
        let (inside, after) = rest.split_once(']')?;
        if inside.is_empty()
            || !inside
                .bytes()
                .all(|b| b.is_ascii_hexdigit() || matches!(b, b':' | b'.'))
            || !inside.contains(':')
        {
            return None;
        }
        let port = match after {
            "" => None,
            _ => Some(parse_port(after.strip_prefix(':')?)?),
        };
        (format!("[{}]", inside.to_ascii_lowercase()), port)
    } else {
        let (host, port) = match authority.split_once(':') {
            Some((host, port)) => (host, Some(parse_port(port)?)),
            None => (authority, None),
        };
        (normalize_host(host)?, port)
    };
    Some(Authority { host, port })
}

fn normalize_host(host: &str) -> Option<String> {
    let host = host.strip_suffix('.').unwrap_or(host);
    if host.is_empty() || host.len() > 253 {
        return None;
    }
    // An all-numeric dotted host is an IPv4 address and must be a
    // valid one; browsers would not treat "999.1.1.1" as this host.
    if host.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        let octets: Vec<&str> = host.split('.').collect();
        if octets.len() != 4
            || octets.iter().any(|octet| {
                octet.is_empty()
                    || (octet.len() > 1 && octet.starts_with('0'))
                    || octet.parse::<u16>().is_ok_and(|n| n > 255)
            })
        {
            return None;
        }
        return Some(host.to_string());
    }
    for label in host.split('.') {
        if label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return None;
        }
    }
    Some(host.to_ascii_lowercase())
}

fn parse_port(port: &str) -> Option<u16> {
    if port.is_empty()
        || !port.bytes().all(|b| b.is_ascii_digit())
        || (port.len() > 1 && port.starts_with('0'))
    {
        return None;
    }
    match port.parse::<u32>() {
        Ok(n) if (1..=65535).contains(&n) => Some(n as u16),
        _ => None,
    }
}
