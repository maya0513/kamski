//! Document assembly and the CSP nonce seam (spec F-08, F-20).
//!
//! The default policy is `default-src 'self'` with script/style/img
//! sources pinned to `'self'` (plus `data:` images), `object-src
//! 'none'`, `base-uri 'self'`, and `frame-ancestors 'none'`. When the
//! frontend has a nonce source, each dispatch stamps its script tags
//! with a fresh nonce and the policy gains `'nonce-...'` in
//! `script-src`. Static generation never carries a nonce: the policy
//! is emitted without one. `'unsafe-inline'` and `'unsafe-eval'` are
//! declaration errors; the nonce seam is the way to allow inline
//! scripts.

use crate::declaration_error;
use crate::html::{Element, Html};
use crate::island::IslandRegistry;
use kamski_core::DeclarationError;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Csp {
    directives: Vec<(String, Option<Vec<String>>)>,
}

impl Csp {
    pub fn default_policy() -> Csp {
        let directive = |name: &str, sources: &[&str]| {
            (
                name.to_string(),
                Some(sources.iter().map(|s| s.to_string()).collect()),
            )
        };
        Csp {
            directives: vec![
                directive("default-src", &["'self'"]),
                directive("script-src", &["'self'"]),
                directive("style-src", &["'self'"]),
                directive("img-src", &["'self'", "data:"]),
                directive("object-src", &["'none'"]),
                directive("base-uri", &["'self'"]),
                directive("frame-ancestors", &["'none'"]),
            ],
        }
    }

    /// Replace (or add) one directive. `None` sources declare a
    /// valueless directive such as `upgrade-insecure-requests`.
    pub fn directive(mut self, name: &str, sources: Option<Vec<String>>) -> Csp {
        match self.directives.iter_mut().find(|(n, _)| n == name) {
            Some(existing) => existing.1 = sources,
            None => self.directives.push((name.to_string(), sources)),
        }
        self
    }

    pub fn remove(mut self, name: &str) -> Csp {
        self.directives.retain(|(n, _)| n != name);
        self
    }

    pub(crate) fn validate(&self) -> Result<(), DeclarationError> {
        for (name, sources) in &self.directives {
            if name.is_empty() || !name.chars().all(|c| c.is_ascii_lowercase() || c == '-') {
                return Err(declaration_error(format!(
                    "CSP directive name {name:?} is invalid; use a \
                     lowercase hyphenated name like \"script-src\""
                )));
            }
            for source in sources.iter().flatten() {
                if source.is_empty()
                    || source
                        .chars()
                        .any(|c| c.is_control() || matches!(c, ' ' | ';' | ',' | '"' | '<' | '>'))
                {
                    return Err(declaration_error(format!(
                        "CSP source {source:?} in {name} is invalid; each \
                         source is one token without spaces or ';'"
                    )));
                }
                if source == "'unsafe-inline'" || source == "'unsafe-eval'" {
                    return Err(declaration_error(format!(
                        "CSP source {source} in {name} defeats the policy; \
                         use the nonce seam for inline scripts instead"
                    )));
                }
            }
        }
        Ok(())
    }

    /// The header value, with the nonce folded into `script-src` when
    /// one is supplied. `None` when no directives remain.
    pub(crate) fn header_value(&self, nonce: Option<&str>) -> Option<String> {
        if self.directives.is_empty() {
            return None;
        }
        let mut parts: Vec<String> = Vec::new();
        let mut script_src_seen = false;
        for (name, sources) in &self.directives {
            let mut sources = sources.clone().unwrap_or_default();
            if name == "script-src" {
                script_src_seen = true;
                if let Some(nonce) = nonce {
                    sources.push(format!("'nonce-{nonce}'"));
                }
            }
            // Deduplicate sources, keeping first occurrence order.
            let mut unique: Vec<String> = Vec::new();
            for source in sources {
                if !unique.contains(&source) {
                    unique.push(source);
                }
            }
            if unique.is_empty() {
                parts.push(name.clone());
            } else {
                parts.push(format!("{name} {}", unique.join(" ")));
            }
        }
        if let Some(nonce) = nonce
            && !script_src_seen
        {
            parts.push(format!("script-src 'self' 'nonce-{nonce}'"));
        }
        Some(parts.join("; "))
    }
}

/// A nonce from the seam must be base64url-shaped and long enough to
/// be unguessable; the generator itself is the caller's CSPRNG.
pub(crate) fn valid_nonce(nonce: &str) -> bool {
    nonce.len() >= 16
        && nonce
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

pub(crate) fn script_tag(src: &str, nonce: Option<&str>) -> Html {
    let mut element = Element::new("script")
        .attr("type", "module")
        .attr("src", src.to_string());
    if let Some(nonce) = nonce {
        element = element.attr("nonce", nonce.to_string());
    }
    element.build().expect("validated asset src")
}

pub(crate) fn style_link(href: &str) -> Html {
    Element::new("link")
        .attr("rel", "stylesheet")
        .attr("href", href.to_string())
        .build()
        .expect("validated asset href")
}

/// Asset tags for the islands a render actually used, deduplicated by
/// URL. Returns (head styles, body-end scripts).
pub(crate) fn island_assets(
    registry: &IslandRegistry,
    used: &[String],
    nonce: Option<&str>,
) -> (Html, Html) {
    let mut styles: Vec<String> = Vec::new();
    let mut scripts: Vec<String> = Vec::new();
    for name in used {
        if let Some(island) = registry.get(name) {
            if let Some(href) = island.style_href()
                && !styles.iter().any(|s| s == href)
            {
                styles.push(href.to_string());
            }
            if let Some(src) = island.script_src()
                && !scripts.iter().any(|s| s == src)
            {
                scripts.push(src.to_string());
            }
        }
    }
    (
        Html::concat(styles.iter().map(|href| style_link(href))),
        Html::concat(scripts.iter().map(|src| script_tag(src, nonce))),
    )
}

/// Assemble the full document: doctype, lang, charset, head, body.
pub(crate) fn assemble_document(
    lang: &str,
    head_inner: Html,
    body: Html,
    body_scripts: Html,
) -> Html {
    let head = Element::new("head")
        .child(
            Element::new("meta")
                .attr("charset", "utf-8")
                .build()
                .expect("static meta"),
        )
        .child(head_inner)
        .build()
        .expect("head element");
    let body = Element::new("body")
        .child(body)
        .child(body_scripts)
        .build()
        .expect("body element");
    let html = Element::new("html")
        .attr("lang", lang.to_string())
        .child(head)
        .child(body)
        .build()
        .expect("html element");
    Html::concat([Html::raw_trusted("<!DOCTYPE html>"), html])
}
