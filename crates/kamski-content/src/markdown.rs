//! Markdown rendering seam (spec C-05, Q-16).
//!
//! The default renderer is pulldown-cmark (feature `pulldown`, on by
//! default) with GFM tables/strikethrough/task lists/footnotes. Raw HTML
//! in the source is dropped unless the renderer is explicitly built with
//! [`HtmlPolicy::AllowAuthorHtml`]; link/image destinations with
//! `javascript:`/`vbscript:`/`data:` schemes are neutralized either way.
//! This is a limited unsafe-HTML removal for author-trusted content, not
//! a sanitizer guarantee for untrusted input.

/// What to do with raw HTML embedded in the markdown source.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum HtmlPolicy {
    /// Drop raw HTML tags (their text content stays). The default.
    #[default]
    StripRawHtml,
    /// Pass raw HTML through verbatim. Only for author-trusted sources
    /// where the author deliberately writes HTML.
    AllowAuthorHtml,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Heading {
    pub level: u8,
    pub text: String,
    /// Slug generated from the heading text, also written as the `id`
    /// attribute in the HTML. Duplicates get `-1`, `-2`, ... suffixes.
    pub id: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Link {
    pub href: String,
    pub text: String,
}

/// One rendered markdown body: HTML plus the headings and links found in
/// it, so pages can build tables of contents and link checks without
/// re-parsing.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Rendered {
    pub html: String,
    pub headings: Vec<Heading>,
    pub links: Vec<Link>,
}

/// The renderer seam. Implementations must be deterministic: the same
/// body renders to the same `Rendered` every time, because entries cache
/// the first render.
pub trait MarkdownRenderer {
    fn render(&self, body: &str) -> Rendered;
}

/// Heading slug: lowercase, whitespace runs become `-`, other punctuation
/// is dropped, letters/digits (including non-ASCII) are kept.
pub fn heading_slug(text: &str) -> String {
    let mut slug = String::new();
    let mut pending_dash = false;
    for c in text.chars() {
        if c.is_alphanumeric() {
            if pending_dash && !slug.is_empty() {
                slug.push('-');
            }
            pending_dash = false;
            slug.extend(c.to_lowercase());
        } else if c.is_whitespace() || c == '-' || c == '_' {
            pending_dash = true;
        }
    }
    if slug.is_empty() {
        "heading".to_string()
    } else {
        slug
    }
}

#[cfg_attr(not(feature = "pulldown"), allow(dead_code))]
pub(crate) fn dangerous_scheme(url: &str) -> bool {
    let trimmed = url.trim_start_matches(|c: char| c.is_control() || c.is_whitespace());
    let Some((scheme, _)) = trimmed.split_once(':') else {
        return false;
    };
    // A scheme is letters/digits/+/-/. starting with a letter; anything
    // else before the ':' means this is a relative path, not a scheme.
    let mut chars = scheme.chars();
    if !matches!(chars.next(), Some(c) if c.is_ascii_alphabetic())
        || !chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
    {
        return false;
    }
    matches!(
        scheme.to_ascii_lowercase().as_str(),
        "javascript" | "vbscript" | "data"
    )
}

#[cfg(feature = "pulldown")]
pub use pulldown_impl::PulldownRenderer;

#[cfg(feature = "pulldown")]
mod pulldown_impl {
    use super::{
        Heading, HtmlPolicy, Link, MarkdownRenderer, Rendered, dangerous_scheme, heading_slug,
    };
    use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd, html};
    use std::collections::HashMap;

    /// pulldown-cmark renderer. `PulldownRenderer::default()` strips raw
    /// HTML; `PulldownRenderer::allowing_author_html()` passes it through.
    #[derive(Clone, Copy, Debug, Default)]
    pub struct PulldownRenderer {
        pub policy: HtmlPolicy,
    }

    impl PulldownRenderer {
        pub fn new(policy: HtmlPolicy) -> PulldownRenderer {
            PulldownRenderer { policy }
        }

        pub fn allowing_author_html() -> PulldownRenderer {
            PulldownRenderer {
                policy: HtmlPolicy::AllowAuthorHtml,
            }
        }
    }

    impl MarkdownRenderer for PulldownRenderer {
        fn render(&self, body: &str) -> Rendered {
            let options = Options::ENABLE_TABLES
                | Options::ENABLE_STRIKETHROUGH
                | Options::ENABLE_TASKLISTS
                | Options::ENABLE_FOOTNOTES;
            let events: Vec<Event<'_>> = Parser::new_ext(body, options).collect();
            let (events, headings, links) = rewrite(events, self.policy);
            let mut html_out = String::new();
            html::push_html(&mut html_out, events.into_iter());
            Rendered {
                html: html_out,
                headings,
                links,
            }
        }
    }

    /// One pass collecting headings/links, dropping raw HTML per policy,
    /// neutralizing dangerous destinations, and stamping heading ids.
    /// Heading text is only known after its start event, so events are
    /// buffered and the start event is patched in place.
    fn rewrite<'a>(
        events: Vec<Event<'a>>,
        policy: HtmlPolicy,
    ) -> (Vec<Event<'a>>, Vec<Heading>, Vec<Link>) {
        let mut out: Vec<Event<'a>> = Vec::with_capacity(events.len());
        let mut headings: Vec<Heading> = Vec::new();
        let mut links: Vec<Link> = Vec::new();
        let mut slug_counts: HashMap<String, usize> = HashMap::new();
        // (out index of the start event, level, text so far)
        let mut open_heading: Option<(usize, u8, String)> = None;
        // (href, text so far); nested links do not occur in markdown.
        let mut open_link: Option<(String, String)> = None;

        for event in events {
            match event {
                Event::Html(_) | Event::InlineHtml(_) if policy == HtmlPolicy::StripRawHtml => {
                    // Dropped. Block HTML takes its inner text with it
                    // (it arrives as one event); inline tags leave the
                    // surrounding text events in place.
                }
                Event::Start(Tag::Heading {
                    level,
                    id,
                    classes,
                    attrs,
                }) => {
                    open_heading = Some((out.len(), level as u8, String::new()));
                    out.push(Event::Start(Tag::Heading {
                        level,
                        id,
                        classes,
                        attrs,
                    }));
                }
                Event::End(TagEnd::Heading(level)) => {
                    if let Some((index, _, text)) = open_heading.take() {
                        let text = text.trim().to_string();
                        let base = heading_slug(&text);
                        let count = slug_counts.entry(base.clone()).or_insert(0);
                        let slug = if *count == 0 {
                            base.clone()
                        } else {
                            format!("{base}-{count}")
                        };
                        *count += 1;
                        if let Event::Start(Tag::Heading { id, .. }) = &mut out[index]
                            && id.is_none()
                        {
                            *id = Some(slug.clone().into());
                        }
                        let id = match &out[index] {
                            Event::Start(Tag::Heading { id: Some(id), .. }) => id.to_string(),
                            _ => slug,
                        };
                        headings.push(Heading {
                            level: level as u8,
                            text,
                            id,
                        });
                    }
                    out.push(Event::End(TagEnd::Heading(level)));
                }
                Event::Start(Tag::Link {
                    link_type,
                    dest_url,
                    title,
                    id,
                }) => {
                    let href = if dangerous_scheme(&dest_url) {
                        "#".to_string()
                    } else {
                        dest_url.to_string()
                    };
                    open_link = Some((href.clone(), String::new()));
                    out.push(Event::Start(Tag::Link {
                        link_type,
                        dest_url: href.into(),
                        title,
                        id,
                    }));
                }
                Event::End(TagEnd::Link) => {
                    if let Some((href, text)) = open_link.take() {
                        links.push(Link {
                            href,
                            text: text.trim().to_string(),
                        });
                    }
                    out.push(Event::End(TagEnd::Link));
                }
                Event::Start(Tag::Image {
                    link_type,
                    dest_url,
                    title,
                    id,
                }) => {
                    let dest_url = if dangerous_scheme(&dest_url) {
                        "#".into()
                    } else {
                        dest_url
                    };
                    out.push(Event::Start(Tag::Image {
                        link_type,
                        dest_url,
                        title,
                        id,
                    }));
                }
                other => {
                    if let Event::Text(text) | Event::Code(text) = &other {
                        if let Some((_, _, heading_text)) = &mut open_heading {
                            heading_text.push_str(text);
                        }
                        if let Some((_, link_text)) = &mut open_link {
                            link_text.push_str(text);
                        }
                    }
                    out.push(other);
                }
            }
        }
        (out, headings, links)
    }
}
