//! Frontend config validation (spec F-21, Q-22 ruling): the Rust
//! core config declares only core settings. Unknown keys are refused
//! at every level — including `cloudflare` and `images`, which this
//! core does not have — rather than silently ignored. Defaults are
//! filled in, the input value is never mutated, and the result is an
//! owned value the caller cannot mutate through the input.
//!
//! Known keys: `site`, `siteOverrideEnv`, `title`, `lang`,
//! `swapNavigation`, `routesDir`, `endpointsDir`, `publicDir`,
//! `outDir`, `openapi`, `trustedClientIpHeader`, `csp`.

use crate::declaration_error;
use crate::head::valid_lang_tag;
use kamski_core::{DeclarationError, Value};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OpenApiConfig {
    pub enabled: bool,
    pub title: Option<String>,
    pub version: Option<String>,
    pub path: String,
}

impl Default for OpenApiConfig {
    fn default() -> OpenApiConfig {
        OpenApiConfig {
            enabled: false,
            title: None,
            version: None,
            path: "/openapi.json".to_string(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FrontendConfig {
    site: Option<String>,
    site_override_env: Option<String>,
    title: Option<String>,
    lang: String,
    swap_navigation: bool,
    routes_dir: String,
    endpoints_dir: String,
    public_dir: String,
    out_dir: String,
    openapi: OpenApiConfig,
    trusted_client_ip_header: Option<String>,
    csp: bool,
}

impl Default for FrontendConfig {
    fn default() -> FrontendConfig {
        FrontendConfig {
            site: None,
            site_override_env: None,
            title: None,
            lang: "en".to_string(),
            swap_navigation: false,
            routes_dir: "routes".to_string(),
            endpoints_dir: "endpoints".to_string(),
            public_dir: "public".to_string(),
            out_dir: "dist".to_string(),
            openapi: OpenApiConfig::default(),
            trusted_client_ip_header: None,
            csp: true,
        }
    }
}

impl FrontendConfig {
    pub fn site(&self) -> Option<&str> {
        self.site.as_deref()
    }
    pub fn site_override_env(&self) -> Option<&str> {
        self.site_override_env.as_deref()
    }
    pub fn title(&self) -> Option<&str> {
        self.title.as_deref()
    }
    pub fn lang(&self) -> &str {
        &self.lang
    }
    pub fn swap_navigation(&self) -> bool {
        self.swap_navigation
    }
    pub fn routes_dir(&self) -> &str {
        &self.routes_dir
    }
    pub fn endpoints_dir(&self) -> &str {
        &self.endpoints_dir
    }
    pub fn public_dir(&self) -> &str {
        &self.public_dir
    }
    pub fn out_dir(&self) -> &str {
        &self.out_dir
    }
    pub fn openapi(&self) -> &OpenApiConfig {
        &self.openapi
    }
    pub fn trusted_client_ip_header(&self) -> Option<&str> {
        self.trusted_client_ip_header.as_deref()
    }
    pub fn csp(&self) -> bool {
        self.csp
    }
}

const KNOWN_KEYS: &[&str] = &[
    "site",
    "siteOverrideEnv",
    "title",
    "lang",
    "swapNavigation",
    "routesDir",
    "endpointsDir",
    "publicDir",
    "outDir",
    "openapi",
    "trustedClientIpHeader",
    "csp",
];

/// Validate a config value (the parsed config object) into a
/// `FrontendConfig`. Every problem found is named in one declaration
/// error, so a config with three mistakes is fixed in one pass.
pub fn validate_config(input: &Value) -> Result<FrontendConfig, DeclarationError> {
    let Some(object) = input.as_object() else {
        return Err(declaration_error(
            "frontend config must be an object; declare settings as \
             key/value pairs"
                .to_string(),
        ));
    };
    let mut config = FrontendConfig::default();
    let mut problems: Vec<String> = Vec::new();
    for (key, value) in object {
        match key.as_str() {
            "site" => {
                if let Some(site) = string_value(key, value, &mut problems) {
                    match validate_origin(&site) {
                        Some(origin) => config.site = Some(origin),
                        None => problems.push(format!(
                            "config site {site:?} is not an origin; declare \
                             only scheme and host, like \"https://example.com\", \
                             with no path prefix"
                        )),
                    }
                }
            }
            "siteOverrideEnv" => {
                if let Some(name) = string_value(key, value, &mut problems) {
                    if valid_env_name(&name) {
                        config.site_override_env = Some(name);
                    } else {
                        problems.push(format!(
                            "config siteOverrideEnv {name:?} is not an \
                             environment variable name"
                        ));
                    }
                }
            }
            "title" => {
                if let Some(title) = string_value(key, value, &mut problems) {
                    if title.trim().is_empty() {
                        problems.push("config title must not be empty".to_string());
                    } else {
                        config.title = Some(title);
                    }
                }
            }
            "lang" => {
                if let Some(lang) = string_value(key, value, &mut problems) {
                    if valid_lang_tag(&lang) {
                        config.lang = lang;
                    } else {
                        problems.push(format!(
                            "config lang {lang:?} is not a language tag; \
                             use a tag like \"ja\" or \"en-US\""
                        ));
                    }
                }
            }
            "swapNavigation" => bool_value(key, value, &mut problems, &mut config.swap_navigation),
            "routesDir" => dir_value(key, value, &mut problems, &mut config.routes_dir),
            "endpointsDir" => dir_value(key, value, &mut problems, &mut config.endpoints_dir),
            "publicDir" => dir_value(key, value, &mut problems, &mut config.public_dir),
            "outDir" => dir_value(key, value, &mut problems, &mut config.out_dir),
            "openapi" => validate_openapi(value, &mut problems, &mut config.openapi),
            "trustedClientIpHeader" => {
                if let Some(header) = string_value(key, value, &mut problems) {
                    let lowered = header.to_ascii_lowercase();
                    if valid_header_name(&lowered) {
                        config.trusted_client_ip_header = Some(lowered);
                    } else {
                        problems.push(format!(
                            "config trustedClientIpHeader {header:?} is not \
                             a header name"
                        ));
                    }
                }
            }
            "csp" => bool_value(key, value, &mut problems, &mut config.csp),
            other => problems.push(format!(
                "config key {other:?} is unknown; this core declares only \
                 {KNOWN_KEYS:?} (cloudflare and images settings do not \
                 exist here and are refused, not ignored)"
            )),
        }
    }
    if config.openapi.enabled {
        if config.openapi.title.is_none() {
            problems.push(
                "config openapi is enabled without a title; declare \
                 openapi.title"
                    .to_string(),
            );
        }
        if config.openapi.version.is_none() {
            problems.push(
                "config openapi is enabled without a version; declare \
                 openapi.version"
                    .to_string(),
            );
        }
    }
    if problems.is_empty() {
        Ok(config)
    } else {
        Err(declaration_error(format!(
            "invalid frontend config: {}",
            problems.join("; ")
        )))
    }
}

fn string_value(key: &str, value: &Value, problems: &mut Vec<String>) -> Option<String> {
    match value.as_str() {
        Some(text) => Some(text.to_string()),
        None => {
            problems.push(format!("config {key} must be a string"));
            None
        }
    }
}

fn bool_value(key: &str, value: &Value, problems: &mut Vec<String>, slot: &mut bool) {
    match value.as_bool() {
        Some(flag) => *slot = flag,
        None => problems.push(format!("config {key} must be a boolean")),
    }
}

fn dir_value(key: &str, value: &Value, problems: &mut Vec<String>, slot: &mut String) {
    let Some(dir) = string_value(key, value, problems) else {
        return;
    };
    match normalize_dir(&dir) {
        Some(normalized) => *slot = normalized,
        None => problems.push(format!(
            "config {key} {dir:?} must be a relative directory inside \
             the project, like \"routes\" or \"src/routes\"; absolute \
             paths, \"..\", and backslashes are refused"
        )),
    }
}

/// Normalize a relative directory: strip one leading `./` and any
/// trailing `/`. Refuse absolute, escaping, or empty shapes.
fn normalize_dir(dir: &str) -> Option<String> {
    if dir.is_empty() || dir.starts_with('/') || dir.contains('\\') {
        return None;
    }
    let dir = dir.strip_prefix("./").unwrap_or(dir);
    let dir = dir.trim_end_matches('/');
    if dir.is_empty() {
        return None;
    }
    let segments: Vec<&str> = dir.split('/').collect();
    if segments
        .iter()
        .any(|segment| segment.is_empty() || *segment == "." || *segment == "..")
    {
        return None;
    }
    if segments
        .iter()
        .any(|segment| segment.chars().any(char::is_control))
    {
        return None;
    }
    Some(segments.join("/"))
}

fn validate_openapi(value: &Value, problems: &mut Vec<String>, slot: &mut OpenApiConfig) {
    if let Some(enabled) = value.as_bool() {
        slot.enabled = enabled;
        return;
    }
    let Some(object) = value.as_object() else {
        problems.push(
            "config openapi must be a boolean or an object with enabled, \
             title, version, and path"
                .to_string(),
        );
        return;
    };
    // An object form declares generation intent; enabled defaults on.
    slot.enabled = true;
    for (key, value) in object {
        match key.as_str() {
            "enabled" => bool_value("openapi.enabled", value, problems, &mut slot.enabled),
            "title" => {
                if let Some(title) = string_value("openapi.title", value, problems) {
                    if title.trim().is_empty() {
                        problems.push("config openapi.title must not be empty".to_string());
                    } else {
                        slot.title = Some(title);
                    }
                }
            }
            "version" => {
                if let Some(version) = string_value("openapi.version", value, problems) {
                    if version.trim().is_empty() {
                        problems.push("config openapi.version must not be empty".to_string());
                    } else {
                        slot.version = Some(version);
                    }
                }
            }
            "path" => {
                if let Some(path) = string_value("openapi.path", value, problems) {
                    if path.starts_with('/')
                        && path.ends_with(".json")
                        && !path.contains(['?', '#'])
                        && !path.chars().any(char::is_control)
                    {
                        slot.path = path;
                    } else {
                        problems.push(format!(
                            "config openapi.path {path:?} must be an \
                             absolute .json path like \"/openapi.json\""
                        ));
                    }
                }
            }
            other => problems.push(format!(
                "config openapi key {other:?} is unknown; declare only \
                 enabled, title, version, and path"
            )),
        }
    }
}

/// An origin: `http(s)://host[:port]`, one trailing slash tolerated
/// and stripped. No path prefix, query, fragment, or userinfo.
fn validate_origin(site: &str) -> Option<String> {
    let rest = site
        .strip_prefix("https://")
        .or_else(|| site.strip_prefix("http://"))?;
    let scheme = if site.starts_with("https://") {
        "https"
    } else {
        "http"
    };
    let authority = rest.strip_suffix('/').unwrap_or(rest);
    if authority.is_empty()
        || authority.contains(['/', '?', '#', '@', ' '])
        || authority.chars().any(char::is_control)
    {
        return None;
    }
    let host = match authority.rsplit_once(':') {
        Some((host, port)) if !authority.starts_with('[') => {
            if port.is_empty() || !port.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
            host
        }
        _ => authority,
    };
    if host.is_empty() {
        return None;
    }
    Some(format!("{scheme}://{authority}"))
}

fn valid_env_name(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn valid_header_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "!#$%&'*+-.^_`|~".contains(c))
}
