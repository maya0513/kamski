//! Login/logout building blocks and return-path handling. The
//! endpoints themselves live in `login_endpoints`, assembled from
//! these parts; a hand-assembled logout endpoint declares
//! `logout_requirements` so declaration-time capability checking
//! covers it.

use std::sync::Arc;

use kamski_core::{Request, Requirement};
use kamski_stores::StoreResult;
use serde_json::Value;

use crate::password::PasswordHasher;
use crate::requirements::{csrf_requirement, session_requirement};
use crate::session::SessionManager;
use crate::session_config::{CreatedSession, Session};

/// Verify a login attempt uniformly: an unknown account
/// (`stored: None`) costs the same dummy hashing as a wrong
/// password and fails the same way.
pub fn verify_login_credentials(
    hasher: &PasswordHasher,
    password: &str,
    stored: Option<&str>,
) -> bool {
    match stored {
        Some(stored) => hasher.verify(password, stored),
        None => hasher.verify_dummy(password),
    }
}

/// Complete a login: destroy any session the request already
/// carries, then issue a fresh one, so a session id fixed before
/// login never becomes the authenticated id.
pub fn complete_login(
    manager: &SessionManager,
    req: Option<&Request>,
    data: Value,
) -> StoreResult<CreatedSession> {
    if let Some(req) = req {
        manager.destroy_session(req)?;
    }
    manager.create_session(data)
}

/// Complete a login from a presented `Cookie` header value, as an
/// endpoint handler sees it through a declared `cookie` input
/// header: destroy the session it names, then issue a fresh one.
pub fn complete_login_presented(
    manager: &SessionManager,
    cookie_header: Option<&str>,
    data: Value,
) -> StoreResult<CreatedSession> {
    manager.destroy_presented_session(cookie_header)?;
    manager.create_session(data)
}

/// The requirements a logout endpoint declares: a session from this
/// manager, then CSRF bound to it.
pub fn logout_requirements(manager: Arc<SessionManager>) -> Vec<Box<dyn Requirement>> {
    vec![
        Box::new(session_requirement(manager.clone())),
        Box::new(csrf_requirement(manager)),
    ]
}

/// Complete a logout: run the application hook with the session
/// being ended (if any), then destroy it and return the clearing
/// cookies to attach to the response. Idempotent: logging out
/// without a session still returns clearing cookies.
pub fn complete_logout(
    manager: &SessionManager,
    req: &Request,
    hook: impl FnOnce(Option<&Session>),
) -> StoreResult<Vec<String>> {
    let session = manager.read_session(req)?;
    hook(session.as_ref());
    manager.destroy_session(req)
}

/// A same-origin absolute path safe to redirect to after login, or
/// `fallback` when the candidate is anything else: external or
/// protocol-relative URLs, relative paths, backslashes, and control
/// characters (including percent-encoded ones) are all rejected. A
/// fallback that is itself unsafe becomes `"/"`.
pub fn safe_return_path(candidate: Option<&str>, fallback: &str) -> String {
    if let Some(candidate) = candidate
        && is_safe_return_path(candidate)
    {
        return candidate.to_string();
    }
    if is_safe_return_path(fallback) {
        fallback.to_string()
    } else {
        "/".to_string()
    }
}

fn is_safe_return_path(path: &str) -> bool {
    if !path.starts_with('/')
        || path.starts_with("//")
        || path.starts_with("/\\")
        || path.contains('\\')
        || path.bytes().any(|b| b <= b' ' || b == 0x7f)
    {
        return false;
    }
    // Percent-encoded controls or backslash would decode into the
    // rejected characters downstream.
    let bytes = path.as_bytes();
    for window in bytes.windows(3) {
        if window[0] == b'%'
            && let Ok(value) =
                u8::from_str_radix(std::str::from_utf8(&window[1..]).unwrap_or("zz"), 16)
            && (value <= b' ' || value == 0x7f || value == b'\\')
        {
            return false;
        }
    }
    true
}

/// The sign-in path carrying `return_path` as its `next` parameter,
/// added once: an existing `next` is kept, the sign-in path's own
/// query and fragment are preserved, and no parameter is added when
/// the return path is the sign-in page itself. `return_path` should
/// already have passed `safe_return_path`.
pub fn sign_in_path_with_next(sign_in_path: &str, return_path: &str) -> String {
    let (before_fragment, fragment) = match sign_in_path.split_once('#') {
        Some((before, fragment)) => (before, Some(fragment)),
        None => (sign_in_path, None),
    };
    let (path, query) = match before_fragment.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (before_fragment, None),
    };
    let return_path_only = return_path.split(['?', '#']).next().unwrap_or(return_path);
    let already_has_next = query.is_some_and(|query| {
        query
            .split('&')
            .any(|pair| pair == "next" || pair.starts_with("next="))
    });
    if already_has_next || return_path_only == path {
        return sign_in_path.to_string();
    }
    let separator = if query.is_some_and(|query| !query.is_empty()) {
        "&"
    } else {
        "?"
    };
    let mut result = format!(
        "{before_fragment}{separator}next={}",
        percent_encode(return_path)
    );
    if let Some(fragment) = fragment {
        result.push('#');
        result.push_str(fragment);
    }
    result
}

fn percent_encode(text: &str) -> String {
    let mut encoded = String::new();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~' | b'/') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}
