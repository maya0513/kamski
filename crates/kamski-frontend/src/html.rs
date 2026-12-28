//! The `Html` newtype and element builder (spec F-07, Q-18).
//!
//! Text is escaped by default. The only way to insert markup verbatim is
//! [`Html::raw_trusted`], whose name states the obligation: the caller
//! asserts the string is already safe HTML (for example output of a
//! trusted markdown renderer). Attribute values are always escaped.

use crate::declaration_error;
use kamski_core::DeclarationError;
use std::fmt;

/// A component is a plain function from props to HTML.
pub type Component<P> = fn(&P) -> Html;

/// Escaped, composable HTML. The inner string is always markup that is
/// safe to embed in a document body.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Html(String);

impl Html {
    /// Escape `text` as HTML text content (`&`, `<`, `>`).
    pub fn text(text: &str) -> Html {
        Html(escape_text(text))
    }

    /// Insert `markup` verbatim. Only for strings the caller knows are
    /// safe HTML; never pass user input here.
    pub fn raw_trusted(markup: impl Into<String>) -> Html {
        Html(markup.into())
    }

    pub fn empty() -> Html {
        Html(String::new())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn into_string(self) -> String {
        self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Concatenate fragments in order.
    pub fn concat(parts: impl IntoIterator<Item = Html>) -> Html {
        let mut out = String::new();
        for part in parts {
            out.push_str(&part.0);
        }
        Html(out)
    }
}

impl fmt::Display for Html {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// Join fragments without a wrapper element.
pub fn fragment(parts: impl IntoIterator<Item = Html>) -> Html {
    Html::concat(parts)
}

/// Escape text content: `&` first, then `<` and `>` (spec F-07).
pub fn escape_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(c),
        }
    }
    out
}

/// Escape an attribute value: text escaping plus `"` (spec F-07).
pub fn escape_attr(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
    out
}

/// Escape for XML: drop characters XML 1.0 forbids, then escape markup
/// and both quotes (spec F-07).
pub fn escape_xml(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\t' | '\n' | '\r' => out.push(c),
            c if (c as u32) < 0x20 || matches!(c as u32, 0xFFFE | 0xFFFF) => {}
            _ => out.push(c),
        }
    }
    out
}

/// One attribute. `value: None` is a boolean attribute (`disabled`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Attr {
    name: String,
    value: Option<String>,
}

impl Attr {
    pub fn new(name: impl Into<String>, value: impl Into<String>) -> Attr {
        Attr {
            name: name.into(),
            value: Some(value.into()),
        }
    }

    pub fn boolean(name: impl Into<String>) -> Attr {
        Attr {
            name: name.into(),
            value: None,
        }
    }

    /// `Some` value renders the attribute; `None` omits it entirely.
    pub fn optional(name: impl Into<String>, value: Option<String>) -> Option<Attr> {
        value.map(|value| Attr::new(name, value))
    }
}

const VOID_ELEMENTS: [&str; 13] = [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track",
    "wbr",
];

fn valid_tag(tag: &str) -> bool {
    let mut chars = tag.chars();
    match chars.next() {
        Some(c) if c.is_ascii_lowercase() => {}
        _ => return false,
    }
    tag.chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !tag.ends_with('-')
}

fn valid_attr_name(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' => {}
        _ => return false,
    }
    name.chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
}

/// Element builder. Declaration problems (bad tag, bad or duplicate
/// attribute, children on a void element) are collected and reported by
/// [`Element::build`], so chaining stays infallible.
#[derive(Clone, Debug)]
pub struct Element {
    tag: String,
    attrs: Vec<Attr>,
    children: Vec<Html>,
    error: Option<DeclarationError>,
}

impl Element {
    pub fn new(tag: &str) -> Element {
        let error = if valid_tag(tag) {
            None
        } else {
            Some(declaration_error(format!(
                "element tag {tag:?} is invalid; use a lowercase tag name \
                 like \"div\" or a custom element name like \"my-widget\""
            )))
        };
        Element {
            tag: tag.to_string(),
            attrs: Vec::new(),
            children: Vec::new(),
            error,
        }
    }

    fn push_attr(mut self, attr: Attr) -> Element {
        if self.error.is_none() {
            if !valid_attr_name(&attr.name) {
                self.error = Some(declaration_error(format!(
                    "attribute name {:?} on <{}> is invalid; use letters, \
                     digits, '-', '_', '.' or ':' starting with a letter",
                    attr.name, self.tag
                )));
            } else if attr.name.len() > 2
                && attr.name[..2].eq_ignore_ascii_case("on")
                && attr.name[2..].chars().all(|c| c.is_ascii_alphabetic())
            {
                // Inline event handlers are an XSS sink and have no place
                // in server-rendered markup; islands own interactivity.
                self.error = Some(declaration_error(format!(
                    "attribute {:?} on <{}> is an inline event handler; \
                     move the behavior into an island instead",
                    attr.name, self.tag
                )));
            } else if self.attrs.iter().any(|a| a.name == attr.name) {
                self.error = Some(declaration_error(format!(
                    "attribute {:?} is declared twice on <{}>; keep one value",
                    attr.name, self.tag
                )));
            }
        }
        self.attrs.push(attr);
        self
    }

    pub fn attr(self, name: &str, value: impl Into<String>) -> Element {
        self.push_attr(Attr::new(name, value))
    }

    /// Boolean attribute, rendered as the bare name when `present`.
    pub fn bool_attr(self, name: &str, present: bool) -> Element {
        if present {
            self.push_attr(Attr::boolean(name))
        } else {
            self
        }
    }

    pub fn attr_if(self, present: bool, name: &str, value: impl Into<String>) -> Element {
        if present {
            self.attr(name, value)
        } else {
            self
        }
    }

    pub fn child(mut self, child: Html) -> Element {
        self.children.push(child);
        self
    }

    pub fn children(mut self, children: impl IntoIterator<Item = Html>) -> Element {
        self.children.extend(children);
        self
    }

    pub fn text(self, text: &str) -> Element {
        self.child(Html::text(text))
    }

    pub fn build(self) -> Result<Html, DeclarationError> {
        if let Some(error) = self.error {
            return Err(error);
        }
        let is_void = VOID_ELEMENTS.contains(&self.tag.as_str());
        if is_void && !self.children.is_empty() {
            return Err(declaration_error(format!(
                "<{}> is a void element and cannot have children; \
                 remove the children or use a container element",
                self.tag
            )));
        }
        let mut out = String::new();
        out.push('<');
        out.push_str(&self.tag);
        for attr in &self.attrs {
            out.push(' ');
            out.push_str(&attr.name);
            if let Some(value) = &attr.value {
                out.push_str("=\"");
                out.push_str(&escape_attr(value));
                out.push('"');
            }
        }
        out.push('>');
        if !is_void {
            for child in &self.children {
                out.push_str(child.as_str());
            }
            out.push_str("</");
            out.push_str(&self.tag);
            out.push('>');
        }
        Ok(Html(out))
    }
}

/// One-shot element construction from attribute and child lists.
pub fn el(tag: &str, attrs: Vec<Attr>, children: Vec<Html>) -> Result<Html, DeclarationError> {
    let mut element = Element::new(tag);
    for attr in attrs {
        element = element.push_attr(attr);
    }
    element.children(children).build()
}
