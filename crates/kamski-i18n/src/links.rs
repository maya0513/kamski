use crate::locale::Locale;
use kamski_validation::DeclarationError;
use std::fmt;

/// A site origin: `https://example.com` with no path prefix, query, or
/// credentials. Canonical URLs and hreflang hrefs are built from the
/// declared origin, never from a request `Host` header.
///
/// NOTE: this belongs in kamski-core (site declaration, spec B-34) once
/// that crate's parallel work lands; it lives here so hreflang generation
/// has a checked origin type in the meantime.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct SiteOrigin(String);

impl SiteOrigin {
    pub fn parse(input: &str) -> Result<SiteOrigin, DeclarationError> {
        let err = |cause: &str, fix: &str| {
            DeclarationError(format!("site origin {input:?} is invalid: {cause}; {fix}"))
        };
        let (scheme, rest) = input.split_once("://").ok_or_else(|| {
            err(
                "it has no scheme",
                "write an absolute origin like \"https://example.com\"",
            )
        })?;
        let scheme = scheme.to_ascii_lowercase();
        if scheme != "http" && scheme != "https" {
            return Err(err(
                "only http and https origins are supported",
                "use \"https://...\"",
            ));
        }
        if rest.contains(['?', '#']) {
            return Err(err(
                "an origin has no query or fragment",
                "remove everything after the host",
            ));
        }
        let authority = rest.strip_suffix('/').unwrap_or(rest);
        if authority.contains('/') {
            return Err(err(
                "path prefixes are not supported",
                "declare the origin only, e.g. \"https://example.com\"",
            ));
        }
        if authority.contains('@') {
            return Err(err(
                "credentials do not belong in a site origin",
                "remove the userinfo",
            ));
        }
        let (host, port) = match authority.rsplit_once(':') {
            Some((host, port)) if !authority.starts_with('[') || host.ends_with(']') => {
                let port: u32 = port
                    .parse()
                    .map_err(|_| err("the port is not a number", "write e.g. \":8443\""))?;
                if port == 0 || port > 65535 {
                    return Err(err(
                        "the port is out of range",
                        "use a port between 1 and 65535",
                    ));
                }
                (host, Some(port))
            }
            _ => (authority, None),
        };
        if host.is_empty() {
            return Err(err("the host is empty", "name the site's host"));
        }
        if !host.is_ascii() {
            return Err(err(
                "the host is not ASCII",
                "use the punycode (xn--...) form",
            ));
        }
        if host
            .bytes()
            .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
        {
            return Err(err(
                "the host contains whitespace or control characters",
                "write the bare host name",
            ));
        }
        let host = host.to_ascii_lowercase();
        let default_port = matches!(
            (scheme.as_str(), port),
            ("http", Some(80)) | ("https", Some(443))
        );
        let origin = match port {
            Some(port) if !default_port => format!("{scheme}://{host}:{port}"),
            _ => format!("{scheme}://{host}"),
        };
        Ok(SiteOrigin(origin))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Join an absolute path onto the origin.
    pub fn absolute_url(&self, path: &str) -> Result<String, DeclarationError> {
        validate_path(path)?;
        Ok(format!("{}{path}", self.0))
    }
}

impl fmt::Display for SiteOrigin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

fn validate_path(path: &str) -> Result<(), DeclarationError> {
    let (pathname, _) = split_suffix(path);
    if !pathname.starts_with('/') || pathname.starts_with("//") {
        return Err(DeclarationError(format!(
            "path {path:?} is not an absolute path; start it with a single \
             '/', e.g. \"/articles\""
        )));
    }
    if pathname.contains('\\') || pathname.bytes().any(|b| b.is_ascii_control()) {
        return Err(DeclarationError(format!(
            "path {path:?} contains a backslash or control character; use \
             '/' separators and percent-encode control characters"
        )));
    }
    Ok(())
}

/// Split off a `?query` / `#fragment` suffix, preserved verbatim.
fn split_suffix(path: &str) -> (&str, &str) {
    match path.find(['?', '#']) {
        Some(index) => path.split_at(index),
        None => (path, ""),
    }
}

/// Prefix `path` with `locale`, unless it is the default locale and
/// default-prefixing is off. Query/fragment suffixes are preserved.
pub fn localize_path(
    path: &str,
    locale: &Locale,
    default_locale: &Locale,
    prefix_default_locale: bool,
) -> Result<String, DeclarationError> {
    validate_path(path)?;
    if locale == default_locale && !prefix_default_locale {
        return Ok(path.to_string());
    }
    let (pathname, suffix) = split_suffix(path);
    Ok(format!("/{locale}{pathname}{suffix}"))
}

/// Split a locale prefix off `path`. `Ok(None)` means the first segment is
/// not a declared locale prefix (including the unprefixed default locale
/// and case-mismatched segments: prefixes are canonical, lowercase as
/// declared). Malformed paths are errors.
pub fn split_locale_path(
    path: &str,
    locales: &[Locale],
    default_locale: &Locale,
    prefix_default_locale: bool,
) -> Result<Option<(Locale, String)>, DeclarationError> {
    validate_path(path)?;
    let (pathname, suffix) = split_suffix(path);
    let mut segments = pathname[1..].splitn(2, '/');
    let first = segments.next().unwrap_or("");
    let rest = segments.next();
    for locale in locales {
        if locale.as_str() == first && (prefix_default_locale || locale != default_locale) {
            let inner = match rest {
                Some(rest) => format!("/{rest}"),
                None => "/".to_string(),
            };
            return Ok(Some((locale.clone(), format!("{inner}{suffix}"))));
        }
    }
    Ok(None)
}

/// One alternate-language version of a path.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Alternate {
    pub locale: Locale,
    pub path: String,
}

/// Alternates for every declared locale, optionally restricted to the
/// locales this content is actually available in.
pub fn alternates(
    path: &str,
    locales: &[Locale],
    default_locale: &Locale,
    prefix_default_locale: bool,
    available: Option<&[Locale]>,
) -> Result<Vec<Alternate>, DeclarationError> {
    let mut out = Vec::new();
    for locale in locales {
        if let Some(available) = available
            && !available.contains(locale)
        {
            continue;
        }
        out.push(Alternate {
            locale: locale.clone(),
            path: localize_path(path, locale, default_locale, prefix_default_locale)?,
        });
    }
    Ok(out)
}

/// One `<link rel="alternate" hreflang=... href=...>` entry.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HreflangAlternate {
    pub hreflang: String,
    pub href: String,
}

/// Absolute hreflang alternates against the declared site origin, with an
/// `x-default` entry pointing at the default locale when requested.
pub fn hreflang_alternates(
    site: &SiteOrigin,
    path: &str,
    locales: &[Locale],
    default_locale: &Locale,
    prefix_default_locale: bool,
    available: Option<&[Locale]>,
    x_default: bool,
) -> Result<Vec<HreflangAlternate>, DeclarationError> {
    let mut out = Vec::new();
    for alternate in alternates(
        path,
        locales,
        default_locale,
        prefix_default_locale,
        available,
    )? {
        out.push(HreflangAlternate {
            hreflang: alternate.locale.as_str(),
            href: site.absolute_url(&alternate.path)?,
        });
    }
    if x_default {
        let default_path =
            localize_path(path, default_locale, default_locale, prefix_default_locale)?;
        out.push(HreflangAlternate {
            hreflang: "x-default".to_string(),
            href: site.absolute_url(&default_path)?,
        });
    }
    Ok(out)
}
