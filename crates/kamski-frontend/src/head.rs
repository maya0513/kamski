//! Document head: title, meta, canonical, hreflang alternates, links,
//! and structured data, with merge rules (spec F-12).
//!
//! Merge order is site default, then layouts outer-to-inner, then the
//! page. The title is single: the last non-empty declaration wins.
//! Meta entries deduplicate by their identifying attribute (name,
//! property, or http-equiv), canonical is single, and alternates
//! deduplicate by hreflang; in each case the later declaration wins.
//! When no `og:title` is declared, one is synthesized from the title.
//!
//! Canonical, alternate, `og:url`, and `og:image` hrefs may be
//! absolute http(s) URLs or absolute paths resolved against the site
//! origin. A relative href with no site origin is an error, never a
//! guess from the request Host header.

use crate::declaration_error;
use crate::html::{Element, Html};
use crate::serializer::encode_value;
use kamski_core::{DeclarationError, Value};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Meta {
    Named { name: String, content: String },
    Property { property: String, content: String },
    HttpEquiv { http_equiv: String, content: String },
}

impl Meta {
    fn key(&self) -> (u8, String) {
        match self {
            Meta::Named { name, .. } => (0, name.to_ascii_lowercase()),
            Meta::Property { property, .. } => (1, property.to_ascii_lowercase()),
            Meta::HttpEquiv { http_equiv, .. } => (2, http_equiv.to_ascii_lowercase()),
        }
    }

    fn content(&self) -> &str {
        match self {
            Meta::Named { content, .. }
            | Meta::Property { content, .. }
            | Meta::HttpEquiv { content, .. } => content,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Alternate {
    pub hreflang: String,
    pub href: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Link {
    pub rel: String,
    pub href: String,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Head {
    title: Option<String>,
    metas: Vec<Meta>,
    canonical: Option<String>,
    alternates: Vec<Alternate>,
    links: Vec<Link>,
    structured_data: Vec<Value>,
}

fn valid_token(text: &str, extra: &[char]) -> bool {
    !text.is_empty()
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || extra.contains(&c))
}

pub(crate) fn valid_lang_tag(tag: &str) -> bool {
    // BCP 47 shape, simplified: a 2-3 letter primary subtag followed by
    // alphanumeric subtags. Full registry validation is i18n's job.
    let mut parts = tag.split('-');
    match parts.next() {
        Some(primary)
            if (2..=3).contains(&primary.len())
                && primary.chars().all(|c| c.is_ascii_alphabetic()) => {}
        _ => return false,
    }
    parts.all(|part| {
        (1..=8).contains(&part.len()) && part.chars().all(|c| c.is_ascii_alphanumeric())
    })
}

/// Resolve an href against the site origin. Absolute http(s) URLs pass
/// through; absolute paths join the origin; anything else is refused.
pub(crate) fn resolve_href(
    site_origin: Option<&str>,
    what: &str,
    href: &str,
) -> Result<String, DeclarationError> {
    let bad_chars = href
        .chars()
        .any(|c| c.is_control() || matches!(c, ' ' | '"' | '<' | '>' | '`'));
    if href.is_empty() || bad_chars {
        return Err(declaration_error(format!(
            "{what} href {href:?} is invalid; use an absolute http(s) URL \
             or an absolute path without spaces or quotes"
        )));
    }
    if href.starts_with("https://") || href.starts_with("http://") {
        return Ok(href.to_string());
    }
    if href.starts_with('/') && !href.starts_with("//") {
        return match site_origin {
            Some(origin) => Ok(format!("{origin}{href}")),
            None => Err(declaration_error(format!(
                "{what} href {href:?} is a path but no site origin is \
                 declared; declare the site origin on the frontend builder \
                 or use an absolute URL"
            ))),
        };
    }
    Err(declaration_error(format!(
        "{what} href {href:?} must be an absolute http(s) URL or an \
         absolute path starting with '/'"
    )))
}

impl Head {
    pub fn new() -> Head {
        Head::default()
    }

    pub fn title(mut self, title: impl Into<String>) -> Head {
        self.title = Some(title.into());
        self
    }

    pub fn description(self, description: impl Into<String>) -> Head {
        self.meta_name("description", description)
    }

    pub fn robots(self, robots: impl Into<String>) -> Head {
        self.meta_name("robots", robots)
    }

    pub fn meta_name(mut self, name: &str, content: impl Into<String>) -> Head {
        self.metas.push(Meta::Named {
            name: name.to_string(),
            content: content.into(),
        });
        self
    }

    pub fn meta_property(mut self, property: &str, content: impl Into<String>) -> Head {
        self.metas.push(Meta::Property {
            property: property.to_string(),
            content: content.into(),
        });
        self
    }

    pub fn meta_http_equiv(mut self, http_equiv: &str, content: impl Into<String>) -> Head {
        self.metas.push(Meta::HttpEquiv {
            http_equiv: http_equiv.to_string(),
            content: content.into(),
        });
        self
    }

    pub fn og_title(self, title: impl Into<String>) -> Head {
        self.meta_property("og:title", title)
    }

    pub fn og_description(self, description: impl Into<String>) -> Head {
        self.meta_property("og:description", description)
    }

    pub fn og_type(self, og_type: impl Into<String>) -> Head {
        self.meta_property("og:type", og_type)
    }

    pub fn og_url(self, url: impl Into<String>) -> Head {
        self.meta_property("og:url", url)
    }

    pub fn og_image(self, image: impl Into<String>) -> Head {
        self.meta_property("og:image", image)
    }

    pub fn canonical(mut self, href: impl Into<String>) -> Head {
        self.canonical = Some(href.into());
        self
    }

    pub fn alternate(mut self, hreflang: &str, href: impl Into<String>) -> Head {
        self.alternates.push(Alternate {
            hreflang: hreflang.to_string(),
            href: href.into(),
        });
        self
    }

    pub fn link(mut self, rel: &str, href: impl Into<String>) -> Head {
        self.links.push(Link {
            rel: rel.to_string(),
            href: href.into(),
        });
        self
    }

    /// Structured data (JSON-LD). The value must be an object with a
    /// non-empty string `@type` (spec F-12).
    pub fn structured_data(mut self, value: Value) -> Head {
        self.structured_data.push(value);
        self
    }

    pub fn title_value(&self) -> Option<&str> {
        self.title.as_deref()
    }

    /// Merge `other` over `self` following the module rules.
    pub fn merge(&mut self, other: Head) {
        if let Some(title) = other.title
            && !title.trim().is_empty()
        {
            self.title = Some(title);
        }
        for meta in other.metas {
            match self.metas.iter_mut().find(|m| m.key() == meta.key()) {
                Some(existing) => *existing = meta,
                None => self.metas.push(meta),
            }
        }
        if other.canonical.is_some() {
            self.canonical = other.canonical;
        }
        for alternate in other.alternates {
            match self
                .alternates
                .iter_mut()
                .find(|a| a.hreflang.eq_ignore_ascii_case(&alternate.hreflang))
            {
                Some(existing) => *existing = alternate,
                None => self.alternates.push(alternate),
            }
        }
        for link in other.links {
            if !self.links.contains(&link) {
                self.links.push(link);
            }
        }
        self.structured_data.extend(other.structured_data);
    }

    pub fn validate(&self) -> Result<(), DeclarationError> {
        if let Some(title) = &self.title
            && title.trim().is_empty()
        {
            return Err(declaration_error(
                "head title is empty; declare a non-empty title or omit it".to_string(),
            ));
        }
        for meta in &self.metas {
            let (what, name) = match meta {
                Meta::Named { name, .. } => ("meta name", name),
                Meta::Property { property, .. } => ("meta property", property),
                Meta::HttpEquiv { http_equiv, .. } => ("meta http-equiv", http_equiv),
            };
            if !valid_token(name, &['-', '_', ':', '.']) {
                return Err(declaration_error(format!(
                    "{what} {name:?} is invalid; use letters, digits, '-', \
                     '_', ':' or '.'"
                )));
            }
            if meta.content().chars().any(char::is_control) {
                return Err(declaration_error(format!(
                    "{what} {name:?} content contains control characters; remove them"
                )));
            }
        }
        for alternate in &self.alternates {
            if alternate.hreflang != "x-default" && !valid_lang_tag(&alternate.hreflang) {
                return Err(declaration_error(format!(
                    "hreflang {:?} is not a language tag; use a tag like \
                     \"ja\" or \"en-US\", or \"x-default\"",
                    alternate.hreflang
                )));
            }
        }
        for link in &self.links {
            if !valid_token(&link.rel, &['-', '_']) {
                return Err(declaration_error(format!(
                    "link rel {:?} is invalid; use a token like \"stylesheet\" or \"icon\"",
                    link.rel
                )));
            }
        }
        for data in &self.structured_data {
            let has_type = data
                .get("@type")
                .and_then(Value::as_str)
                .is_some_and(|t| !t.trim().is_empty());
            if !data.is_object() || !has_type {
                return Err(declaration_error(
                    "structured data must be an object with a non-empty \
                     string \"@type\"; add the schema.org type"
                        .to_string(),
                ));
            }
        }
        Ok(())
    }

    /// Render the inner head markup (charset is the document's job).
    /// `nonce` stamps structured-data scripts for CSP.
    pub(crate) fn render(
        &self,
        site_origin: Option<&str>,
        nonce: Option<&str>,
    ) -> Result<Html, DeclarationError> {
        self.validate()?;
        let mut parts: Vec<Html> = Vec::new();
        if let Some(title) = &self.title {
            parts.push(Element::new("title").text(title).build()?);
        }
        let mut metas = self.metas.clone();
        let has_og_title = metas.iter().any(|m| {
            matches!(m, Meta::Property { property, .. } if property.eq_ignore_ascii_case("og:title"))
        });
        if !has_og_title && let Some(title) = &self.title {
            metas.push(Meta::Property {
                property: "og:title".to_string(),
                content: title.clone(),
            });
        }
        for meta in &metas {
            let element = match meta {
                Meta::Named { name, content } => Element::new("meta")
                    .attr("name", name.clone())
                    .attr("content", content.clone()),
                Meta::Property { property, content } => {
                    let content = if property.eq_ignore_ascii_case("og:url")
                        || property.eq_ignore_ascii_case("og:image")
                    {
                        resolve_href(site_origin, property, content)?
                    } else {
                        content.clone()
                    };
                    Element::new("meta")
                        .attr("property", property.clone())
                        .attr("content", content)
                }
                Meta::HttpEquiv {
                    http_equiv,
                    content,
                } => Element::new("meta")
                    .attr("http-equiv", http_equiv.clone())
                    .attr("content", content.clone()),
            };
            parts.push(element.build()?);
        }
        if let Some(canonical) = &self.canonical {
            let href = resolve_href(site_origin, "canonical", canonical)?;
            parts.push(
                Element::new("link")
                    .attr("rel", "canonical")
                    .attr("href", href)
                    .build()?,
            );
        }
        for alternate in &self.alternates {
            let href = resolve_href(site_origin, "hreflang alternate", &alternate.href)?;
            parts.push(
                Element::new("link")
                    .attr("rel", "alternate")
                    .attr("hreflang", alternate.hreflang.clone())
                    .attr("href", href)
                    .build()?,
            );
        }
        for link in &self.links {
            parts.push(
                Element::new("link")
                    .attr("rel", link.rel.clone())
                    .attr("href", link.href.clone())
                    .build()?,
            );
        }
        for data in &self.structured_data {
            let json = encode_value(data).map_err(|e| declaration_error(e.0))?;
            let mut element = Element::new("script").attr("type", "application/ld+json");
            if let Some(nonce) = nonce {
                element = element.attr("nonce", nonce.to_string());
            }
            parts.push(element.child(Html::raw_trusted(json)).build()?);
        }
        Ok(Html::concat(parts))
    }
}
