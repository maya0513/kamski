//! Site origin, typed environment resolution, and deferred values
//! (spec B-34/B-35). The site is an origin only; a path prefix is a
//! declaration error, and the origin is never derived from `Host`.

use std::collections::BTreeMap;

use kamski_core::DeclarationError;
use kamski_validation::Value;

use crate::declare_more::parse_origin;

/// A declared site origin such as `https://example.com`.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Site {
    origin: String,
}

impl Site {
    pub fn parse(raw: &str) -> Result<Site, DeclarationError> {
        // A lone trailing slash is the origin itself; anything more
        // is a path prefix, which is not supported.
        let trimmed = raw.strip_suffix('/').unwrap_or(raw);
        parse_origin(trimmed)
            .map(|origin| Site { origin })
            .map_err(|cause| {
                DeclarationError(format!(
                    "site {raw:?} {cause}; declare the origin only, such as \
                 \"https://example.com\" — serving under a path prefix is not \
                 supported"
                ))
            })
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    /// Join a site-relative absolute path onto the origin.
    pub fn absolute_url(&self, path: &str) -> Result<String, DeclarationError> {
        if !path.starts_with('/')
            || path.starts_with("//")
            || path.contains('\\')
            || path.chars().any(char::is_control)
        {
            return Err(DeclarationError(format!(
                "site path {path:?} is not a site-relative absolute path; pass a \
                 path such as \"/reset-password\" so the link keeps this origin"
            )));
        }
        Ok(format!("{}{path}", self.origin))
    }
}

/// Join `path` onto a declared site, refusing to answer a relative
/// URL when no site is declared (spec B-34).
pub fn absolute_site_url(site: Option<&Site>, path: &str) -> Result<String, DeclarationError> {
    let Some(site) = site else {
        return Err(DeclarationError(
            "no site is declared, so no absolute URL can be built; declare the \
             site origin instead of deriving one from the request Host header"
                .into(),
        ));
    };
    site.absolute_url(path)
}

/// Resolve the server site: the override environment variable when
/// set, otherwise the declared site (spec B-34). The declared site
/// itself is what sitemap/canonical generation keeps using.
pub fn resolve_site(
    declared: Option<&Site>,
    override_env: Option<&str>,
    env: &BTreeMap<String, String>,
) -> Result<Option<Site>, DeclarationError> {
    if let Some(name) = override_env {
        if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
            return Err(DeclarationError(format!(
                "siteOverrideEnv {name:?} is not an environment variable name; \
                 name the variable that may override the site"
            )));
        }
        if let Some(value) = env.get(name) {
            return Site::parse(value).map(Some).map_err(|error| {
                DeclarationError(format!("{name} does not hold a site origin: {error}"))
            });
        }
    }
    Ok(declared.cloned())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EnvKind {
    String,
    Int,
    Bool,
    Url,
}

/// One typed environment declaration (spec B-35). A secret is
/// required in production and may carry a development default; the
/// resolved values never appear in error messages.
#[derive(Clone, Debug)]
pub struct EnvVar {
    pub name: String,
    pub kind: EnvKind,
    pub required: bool,
    pub default: Option<String>,
    pub secret: bool,
    /// Environment variable holding the previous secret during
    /// rotation; resolved alongside the current one.
    pub previous: Option<String>,
}

impl EnvVar {
    pub fn new(name: &str, kind: EnvKind) -> EnvVar {
        EnvVar {
            name: name.to_string(),
            kind,
            required: true,
            default: None,
            secret: false,
            previous: None,
        }
    }

    pub fn secret(name: &str) -> EnvVar {
        EnvVar {
            secret: true,
            ..EnvVar::new(name, EnvKind::String)
        }
    }

    pub fn optional(mut self) -> EnvVar {
        self.required = false;
        self
    }

    pub fn default(mut self, default: &str) -> EnvVar {
        self.default = Some(default.to_string());
        self
    }

    pub fn previous(mut self, previous_env: &str) -> EnvVar {
        self.previous = Some(previous_env.to_string());
        self
    }
}

#[derive(Clone, Debug, Default)]
pub struct EnvDecl {
    pub vars: Vec<EnvVar>,
    /// In production, secrets and required vars have no fallback.
    pub production: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EnvValues {
    values: BTreeMap<String, Value>,
}

impl EnvValues {
    pub fn get(&self, name: &str) -> Option<&Value> {
        self.values.get(name)
    }

    pub fn string(&self, name: &str) -> Option<&str> {
        self.values.get(name).and_then(Value::as_str)
    }

    /// Current secret first, then the previous one when set, for
    /// verification during rotation (spec B-35).
    pub fn secret_versions(&self, name: &str) -> Vec<&str> {
        let mut versions = Vec::new();
        if let Some(current) = self.string(name) {
            versions.push(current);
        }
        if let Some(previous) = self
            .values
            .get(&format!("{name}__previous"))
            .and_then(Value::as_str)
        {
            versions.push(previous);
        }
        versions
    }
}

impl EnvDecl {
    /// Resolve every declared variable, collecting all problems
    /// (without values) into one error (spec B-35).
    pub fn resolve(&self, env: &BTreeMap<String, String>) -> Result<EnvValues, DeclarationError> {
        let mut problems: Vec<String> = Vec::new();
        let mut values = BTreeMap::new();
        let mut seen: Vec<&str> = Vec::new();
        for var in &self.vars {
            if var.name.is_empty()
                || !var
                    .name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_')
            {
                problems.push(format!(
                    "{:?} is not an environment variable name",
                    var.name
                ));
                continue;
            }
            if seen.contains(&var.name.as_str()) {
                problems.push(format!("{} is declared twice", var.name));
                continue;
            }
            seen.push(&var.name);
            let raw = env.get(&var.name).cloned().or_else(|| {
                if self.production && var.secret {
                    None
                } else {
                    var.default.clone()
                }
            });
            let Some(raw) = raw else {
                if var.required || (self.production && var.secret) {
                    problems.push(format!(
                        "{} is not set{}",
                        var.name,
                        if var.secret && self.production {
                            " (a secret is required in production)"
                        } else {
                            ""
                        }
                    ));
                }
                continue;
            };
            match parse_env_value(var.kind, &raw) {
                Some(value) => {
                    values.insert(var.name.clone(), value);
                    if let Some(previous) = &var.previous
                        && let Some(previous_value) = env.get(previous)
                    {
                        values.insert(
                            format!("{}__previous", var.name),
                            Value::String(previous_value.clone()),
                        );
                    }
                }
                None => problems.push(format!(
                    "{} does not parse as {}",
                    var.name,
                    match var.kind {
                        EnvKind::String => "a string",
                        EnvKind::Int => "an integer",
                        EnvKind::Bool => "a boolean (true/false)",
                        EnvKind::Url => "an http(s) URL",
                    }
                )),
            }
        }
        if problems.is_empty() {
            Ok(EnvValues { values })
        } else {
            Err(DeclarationError(format!(
                "environment declaration cannot be resolved: {}; set the named \
                 variables (values are not shown)",
                problems.join("; ")
            )))
        }
    }
}

fn parse_env_value(kind: EnvKind, raw: &str) -> Option<Value> {
    Some(match kind {
        EnvKind::String => Value::String(raw.to_string()),
        EnvKind::Int => {
            let value: i64 = raw.trim().parse().ok()?;
            if raw.trim() != value.to_string() && raw.trim() != format!("+{value}") {
                return None;
            }
            Value::from(value)
        }
        EnvKind::Bool => match raw.trim() {
            "true" => Value::Bool(true),
            "false" => Value::Bool(false),
            _ => return None,
        },
        EnvKind::Url => {
            let (scheme, rest) = raw.split_once("://")?;
            if (scheme != "http" && scheme != "https") || rest.is_empty() {
                return None;
            }
            Value::String(raw.to_string())
        }
    })
}
