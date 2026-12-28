//! Page-cache and sitemap declarations (spec F-06, F-14).

use crate::ctx::PageError;
use crate::declaration_error;
use kamski_core::{DeclarationError, ParamValue, Params, RoutePattern, Value};

/// Page-cache declaration (spec F-06). The cache runtime is out of
/// scope (Q-23); the declaration is validated and tags expand here.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PageCache {
    ttl_seconds: u64,
    tags: Vec<String>,
    vary: Vec<String>,
}

impl PageCache {
    pub fn new(ttl_seconds: u64) -> PageCache {
        PageCache {
            ttl_seconds,
            tags: Vec::new(),
            vary: Vec::new(),
        }
    }

    /// A tag template; `{name}` placeholders must name route params.
    pub fn tag(mut self, template: &str) -> PageCache {
        self.tags.push(template.to_string());
        self
    }

    pub fn vary(mut self, header: &str) -> PageCache {
        let header = header.to_ascii_lowercase();
        if !self.vary.contains(&header) {
            self.vary.push(header);
        }
        self
    }

    pub fn ttl_seconds(&self) -> u64 {
        self.ttl_seconds
    }

    pub fn vary_headers(&self) -> &[String] {
        &self.vary
    }

    pub(crate) fn validate(&self, pattern: &RoutePattern) -> Result<(), DeclarationError> {
        if self.ttl_seconds == 0 {
            return Err(declaration_error(
                "page cache ttl_seconds must be positive; declare a \
                 positive TTL or drop the cache declaration"
                    .to_string(),
            ));
        }
        for template in &self.tags {
            if template.trim().is_empty() {
                return Err(declaration_error(
                    "page cache tag template is empty; declare a non-empty tag".to_string(),
                ));
            }
            for name in placeholders(template)? {
                if !pattern.all_param_names().contains(&name.as_str()) {
                    return Err(declaration_error(format!(
                        "page cache tag template {template:?} uses \
                         placeholder {{{name}}} which is not a route param \
                         of {:?}; use one of {:?}",
                        pattern.as_str(),
                        pattern.all_param_names()
                    )));
                }
            }
        }
        let mut vary: Vec<&str> = Vec::new();
        for header in &self.vary {
            if header.is_empty()
                || !header
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-')
            {
                return Err(declaration_error(format!(
                    "page cache vary header {header:?} is not a header name"
                )));
            }
            if ["authorization", "cookie", "proxy-authorization"].contains(&header.as_str()) {
                return Err(declaration_error(format!(
                    "page cache vary header {header:?} carries credentials; \
                     cached pages must not vary on credentials"
                )));
            }
            if !vary.contains(&header.as_str()) {
                vary.push(header);
            }
        }
        if vary.len() > 32 {
            return Err(declaration_error(format!(
                "page cache declares {} vary dimensions; the limit is 32",
                vary.len()
            )));
        }
        Ok(())
    }

    /// Expand tag templates against matched params. Rest params join
    /// with `/` (spec F-03). Expanded tags are capped at 256 bytes.
    pub fn expand_tags(&self, params: &Params) -> Result<Vec<String>, PageError> {
        let mut out: Vec<String> = Vec::new();
        for template in &self.tags {
            let mut expanded = String::new();
            let mut rest = template.as_str();
            while let Some(open) = rest.find('{') {
                expanded.push_str(&rest[..open]);
                let close = rest[open..].find('}').map(|i| open + i).ok_or_else(|| {
                    PageError::Error(format!("cache tag template {template:?} is malformed"))
                })?;
                let name = &rest[open + 1..close];
                let value = params
                    .iter()
                    .find(|(key, _)| key == name)
                    .map(|(_, value)| match value {
                        ParamValue::Single(value) => value.clone(),
                        ParamValue::Rest(values) => values.join("/"),
                    })
                    .ok_or_else(|| {
                        PageError::Error(format!(
                            "cache tag template {template:?} needs param {name:?} \
                             which the route did not supply"
                        ))
                    })?;
                expanded.push_str(&value);
                rest = &rest[close + 1..];
            }
            expanded.push_str(rest);
            if expanded.len() > 256 {
                return Err(PageError::Error(format!(
                    "expanded cache tag from {template:?} exceeds 256 bytes"
                )));
            }
            if !out.contains(&expanded) {
                out.push(expanded);
            }
        }
        Ok(out)
    }
}

fn placeholders(template: &str) -> Result<Vec<String>, DeclarationError> {
    let mut names = Vec::new();
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        let Some(close) = rest[open..].find('}').map(|i| open + i) else {
            return Err(declaration_error(format!(
                "cache tag template {template:?} has an unclosed placeholder; \
                 write placeholders as {{name}}"
            )));
        };
        let name = &rest[open + 1..close];
        if name.is_empty() || name.contains('{') {
            return Err(declaration_error(format!(
                "cache tag template {template:?} has a malformed placeholder; \
                 write placeholders as {{name}}"
            )));
        }
        names.push(name.to_string());
        rest = &rest[close + 1..];
    }
    if rest.contains('}') {
        return Err(declaration_error(format!(
            "cache tag template {template:?} has a stray '}}'; write \
             placeholders as {{name}}"
        )));
    }
    Ok(names)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChangeFreq {
    Always,
    Hourly,
    Daily,
    Weekly,
    Monthly,
    Yearly,
    Never,
}

impl ChangeFreq {
    pub fn as_str(&self) -> &'static str {
        match self {
            ChangeFreq::Always => "always",
            ChangeFreq::Hourly => "hourly",
            ChangeFreq::Daily => "daily",
            ChangeFreq::Weekly => "weekly",
            ChangeFreq::Monthly => "monthly",
            ChangeFreq::Yearly => "yearly",
            ChangeFreq::Never => "never",
        }
    }
}

/// Sitemap declaration (spec F-14). Entry collection is in
/// `static_gen`; file writing is out of scope (Q-20).
#[derive(Clone, Debug, PartialEq)]
pub struct Sitemap {
    priority: Option<f64>,
    changefreq: Option<ChangeFreq>,
    lastmod: Option<String>,
    paths: Vec<String>,
}

impl Sitemap {
    pub fn new() -> Sitemap {
        Sitemap {
            priority: None,
            changefreq: None,
            lastmod: None,
            paths: Vec::new(),
        }
    }

    pub fn priority(mut self, priority: f64) -> Sitemap {
        self.priority = Some(priority);
        self
    }

    pub fn changefreq(mut self, changefreq: ChangeFreq) -> Sitemap {
        self.changefreq = Some(changefreq);
        self
    }

    /// `YYYY-MM-DD`.
    pub fn lastmod(mut self, lastmod: &str) -> Sitemap {
        self.lastmod = Some(lastmod.to_string());
        self
    }

    /// Concrete paths for a parameterized server/client page (static
    /// pages enumerate through `static_paths` instead).
    pub fn path(mut self, path: &str) -> Sitemap {
        self.paths.push(path.to_string());
        self
    }

    pub(crate) fn priority_value(&self) -> Option<f64> {
        self.priority
    }

    pub(crate) fn changefreq_value(&self) -> Option<ChangeFreq> {
        self.changefreq
    }

    pub(crate) fn lastmod_value(&self) -> Option<&str> {
        self.lastmod.as_deref()
    }

    pub(crate) fn paths(&self) -> &[String] {
        &self.paths
    }

    pub(crate) fn validate(&self) -> Result<(), DeclarationError> {
        if let Some(priority) = self.priority
            && (!priority.is_finite() || !(0.0..=1.0).contains(&priority))
        {
            return Err(declaration_error(format!(
                "sitemap priority {priority} is outside 0.0-1.0; declare \
                 a priority in that range"
            )));
        }
        if let Some(lastmod) = &self.lastmod {
            let valid = kamski_validation::date()
                .validate(&Value::String(lastmod.clone()))
                .is_ok();
            if !valid {
                return Err(declaration_error(format!(
                    "sitemap lastmod {lastmod:?} is not a YYYY-MM-DD date"
                )));
            }
        }
        for path in &self.paths {
            if !path.starts_with('/')
                || path.contains(['?', '#'])
                || path.chars().any(char::is_control)
            {
                return Err(declaration_error(format!(
                    "sitemap path {path:?} must be an absolute path \
                     without query or fragment"
                )));
            }
        }
        Ok(())
    }
}

impl Default for Sitemap {
    fn default() -> Sitemap {
        Sitemap::new()
    }
}
