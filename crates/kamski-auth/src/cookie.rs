//! Cookie declaration rules: names, the `__Host-` prefix, and
//! `Set-Cookie` rendering. Only `SameSite=Lax` and `SameSite=Strict`
//! exist; there is no `None` to declare.

use kamski_core::DeclarationError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SameSite {
    Lax,
    Strict,
}

impl SameSite {
    fn as_str(self) -> &'static str {
        match self {
            SameSite::Lax => "Lax",
            SameSite::Strict => "Strict",
        }
    }
}

/// The resolved session and CSRF cookie names after `__Host-`
/// prefixing, validated as a pair.
pub(crate) struct CookieNames {
    pub session: String,
    pub csrf: String,
}

pub(crate) fn resolve_cookie_names(
    session_name: &str,
    csrf_name: &str,
    host_prefix: bool,
    secure: bool,
) -> Result<CookieNames, DeclarationError> {
    check_cookie_name("cookie_name", session_name)?;
    check_cookie_name("csrf_cookie_name", csrf_name)?;
    for (field, name) in [
        ("cookie_name", session_name),
        ("csrf_cookie_name", csrf_name),
    ] {
        if host_prefix && name.starts_with("__Host-") {
            return Err(DeclarationError(format!(
                "session manager {field} {name:?} already starts with \"__Host-\" while \
                 host_prefix is declared; remove the prefix from the name or drop \
                 host_prefix, because the prefix would otherwise be applied twice"
            )));
        }
        if !secure && (name.starts_with("__Host-") || name.starts_with("__Secure-")) {
            return Err(DeclarationError(format!(
                "session manager {field} {name:?} uses a \"__Host-\"/\"__Secure-\" prefix \
                 but secure is false; browsers reject such cookies without Secure, so \
                 declare secure: true or rename the cookie without the prefix"
            )));
        }
    }
    if host_prefix && !secure {
        return Err(DeclarationError(
            "session manager declares host_prefix but secure is false; \"__Host-\" \
             cookies require Secure (and Path=/ with no Domain, which the manager \
             already emits), so declare secure: true or drop host_prefix"
                .to_string(),
        ));
    }
    let prefix = if host_prefix { "__Host-" } else { "" };
    let names = CookieNames {
        session: format!("{prefix}{session_name}"),
        csrf: format!("{prefix}{csrf_name}"),
    };
    if names.session == names.csrf {
        return Err(DeclarationError(format!(
            "session manager cookie_name and csrf_cookie_name both resolve to {:?}; \
             declare two different cookie names so the session and CSRF cookies do \
             not overwrite each other",
            names.session
        )));
    }
    Ok(names)
}

/// RFC 6265 cookie-name: a token. Separators such as `(`, `)`, `=`,
/// `;`, and `,` are rejected at declaration time.
fn check_cookie_name(field: &str, name: &str) -> Result<(), DeclarationError> {
    let valid = !name.is_empty()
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
        });
    if valid {
        Ok(())
    } else {
        Err(DeclarationError(format!(
            "session manager {field} {name:?} is not an RFC 6265 cookie name; declare \
             a non-empty token name without spaces, separators, or control characters"
        )))
    }
}

pub(crate) fn render_cookie(
    name: &str,
    value: &str,
    http_only: bool,
    same_site: SameSite,
    secure: bool,
    max_age_seconds: Option<u64>,
) -> String {
    let mut cookie = format!("{name}={value}; Path=/");
    if http_only {
        cookie.push_str("; HttpOnly");
    }
    cookie.push_str(&format!("; SameSite={}", same_site.as_str()));
    if secure {
        cookie.push_str("; Secure");
    }
    if let Some(max_age) = max_age_seconds {
        cookie.push_str(&format!("; Max-Age={max_age}"));
    }
    cookie
}
