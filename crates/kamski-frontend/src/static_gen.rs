//! Static generation and sitemap entry collection (spec F-03, F-14,
//! Q-20). Both return values; writing files is the caller's job.
//!
//! Static pages enumerate concrete params through `static_paths`
//! (paramless pages contribute one entry). Param values must match
//! the pattern's names exactly, be non-empty, contain no `/` or
//! control characters, and are percent-encoded into the concrete
//! path. Duplicate concrete paths across static pages are an error.
//! Generated documents carry no CSP nonce (spec F-20); the policy
//! header is returned alongside for the caller to serve.

use crate::ctx::{PageError, RenderMode};
use crate::declaration_error;
use crate::frontend::Frontend;
use crate::page::Page;
use kamski_core::{DeclarationError, Method, ParamValue, Params, Request};
use std::fmt;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StaticPage {
    pub path: String,
    pub html: String,
    pub headers: Vec<(String, String)>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SitemapEntry {
    pub loc: String,
    pub priority: Option<f64>,
    pub changefreq: Option<&'static str>,
    pub lastmod: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GenerationError {
    pub path: String,
    pub message: String,
}

impl fmt::Display for GenerationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "static generation for {:?}: {}", self.path, self.message)
    }
}

impl std::error::Error for GenerationError {}

fn generation_error(path: &str, message: String) -> GenerationError {
    GenerationError {
        path: path.to_string(),
        message,
    }
}

fn percent_encode_segment(segment: &str) -> String {
    let mut out = String::new();
    for byte in segment.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn valid_param_value(value: &str) -> bool {
    !value.is_empty() && !value.contains('/') && !value.chars().any(char::is_control)
}

/// Build the concrete path for one static entry, validating the
/// enumerated params against the pattern.
fn concrete_path(page: &Page, params: &Params) -> Result<String, GenerationError> {
    let pattern = page.path();
    let fail = |message: String| generation_error(pattern, message);
    let expected = page.pattern.all_param_names();
    for (name, _) in params {
        if !expected.contains(&name.as_str()) {
            return Err(fail(format!(
                "static_paths supplied param {name:?} which the pattern \
                 does not declare; declared params are {expected:?}"
            )));
        }
    }
    let mut segments: Vec<String> = Vec::new();
    for segment in pattern.split('/').filter(|s| !s.is_empty()) {
        if let Some(name) = segment
            .strip_prefix("[...")
            .and_then(|s| s.strip_suffix(']'))
        {
            match params.iter().find(|(key, _)| key == name) {
                Some((_, ParamValue::Rest(values))) => {
                    for value in values {
                        if !valid_param_value(value) {
                            return Err(fail(format!(
                                "rest param {name:?} element {value:?} is \
                                 empty or contains '/' or control characters"
                            )));
                        }
                        segments.push(percent_encode_segment(value));
                    }
                }
                Some(_) => {
                    return Err(fail(format!(
                        "param {name:?} must be a rest (array) value in static_paths"
                    )));
                }
                None => {
                    return Err(fail(format!(
                        "static_paths entry is missing rest param {name:?}"
                    )));
                }
            }
        } else if let Some(name) = segment.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
            match params.iter().find(|(key, _)| key == name) {
                Some((_, ParamValue::Single(value))) => {
                    if !valid_param_value(value) {
                        return Err(fail(format!(
                            "param {name:?} value {value:?} is empty or \
                             contains '/' or control characters"
                        )));
                    }
                    segments.push(percent_encode_segment(value));
                }
                Some(_) => {
                    return Err(fail(format!(
                        "param {name:?} must be a single value in static_paths"
                    )));
                }
                None => {
                    return Err(fail(format!(
                        "static_paths entry is missing param {name:?}"
                    )));
                }
            }
        } else {
            segments.push(segment.to_string());
        }
    }
    Ok(format!("/{}", segments.join("/")))
}

impl Frontend {
    /// Enumerate (concrete path, params) for one static page.
    fn static_entries(&self, page: &Page) -> Result<Vec<(String, Params)>, GenerationError> {
        let entries = match &page.static_paths {
            Some(paths) => paths().map_err(|error| match error {
                PageError::Error(message) => generation_error(page.path(), message),
                PageError::NotFound => generation_error(
                    page.path(),
                    "static_paths returned notFound; enumeration must list every path".to_string(),
                ),
                PageError::Redirect { .. } => generation_error(
                    page.path(),
                    "static_paths returned a redirect; enumeration must list every path"
                        .to_string(),
                ),
            })?,
            None => vec![Vec::new()],
        };
        entries
            .iter()
            .map(|params| concrete_path(page, params).map(|path| (path, params.clone())))
            .collect()
    }

    /// Render every static page. The first failure stops generation
    /// and names the page; nothing is written anywhere.
    pub fn generate_static(&self) -> Result<Vec<StaticPage>, GenerationError> {
        let mut out: Vec<StaticPage> = Vec::new();
        // Static error pages generate too (a static host serves the
        // 404 document); sitemap collection still excludes them.
        let static_pages = self
            .pages
            .iter()
            .chain(self.not_found_page.iter())
            .chain(self.error_page.iter())
            .filter(|page| page.render_mode == RenderMode::Static);
        for page in static_pages {
            for (path, params) in self.static_entries(page)? {
                if out.iter().any(|existing| existing.path == path) {
                    return Err(generation_error(
                        &path,
                        "two static entries generate the same path; \
                         remove the duplicate from static_paths"
                            .to_string(),
                    ));
                }
                let request = Request::new(Method::Get, path.clone(), "", Vec::new(), Vec::new());
                let html = self
                    .render_document(page, &request, &params)
                    .map_err(|error| match error {
                        PageError::Error(message) => generation_error(&path, message),
                        PageError::NotFound => generation_error(
                            &path,
                            "load returned notFound for an enumerated static path".to_string(),
                        ),
                        PageError::Redirect { location, .. } => generation_error(
                            &path,
                            format!(
                                "load redirected to {location:?}; static pages \
                                 cannot redirect at generation time"
                            ),
                        ),
                    })?;
                let mut headers = vec![(
                    "content-type".to_string(),
                    "text/html; charset=utf-8".to_string(),
                )];
                if let Some(policy) = self.csp_header(None) {
                    headers.push(("content-security-policy".to_string(), policy));
                }
                out.push(StaticPage {
                    path,
                    html,
                    headers,
                });
            }
        }
        Ok(out)
    }

    /// Collect sitemap entries from pages declaring a sitemap. The
    /// site origin is required: entries are absolute URLs, never
    /// derived from a request.
    pub fn sitemap_entries(&self) -> Result<Vec<SitemapEntry>, DeclarationError> {
        let Some(origin) = &self.config.site_origin else {
            return Err(declaration_error(
                "sitemap entries need a site origin; declare \
                 .site_origin(\"https://example.com\") on the frontend builder"
                    .to_string(),
            ));
        };
        let mut out: Vec<SitemapEntry> = Vec::new();
        for page in &self.pages {
            let Some(sitemap) = &page.sitemap else {
                continue;
            };
            let paths: Vec<String> = if page.render_mode == RenderMode::Static {
                self.static_entries(page)
                    .map_err(|e| declaration_error(e.to_string()))?
                    .into_iter()
                    .map(|(path, _)| path)
                    .collect()
            } else if page.pattern.all_param_names().is_empty() {
                vec![page.path().to_string()]
            } else {
                sitemap.paths().to_vec()
            };
            for path in paths {
                let loc = format!("{origin}{path}");
                if out.iter().any(|entry| entry.loc == loc) {
                    return Err(declaration_error(format!(
                        "sitemap entry {loc:?} is produced twice; remove \
                         the duplicate declaration"
                    )));
                }
                out.push(SitemapEntry {
                    loc,
                    priority: sitemap.priority_value(),
                    changefreq: sitemap.changefreq_value().map(|freq| freq.as_str()),
                    lastmod: sitemap.lastmod_value().map(str::to_string),
                });
            }
        }
        out.sort_by(|a, b| a.loc.cmp(&b.loc));
        Ok(out)
    }
}
