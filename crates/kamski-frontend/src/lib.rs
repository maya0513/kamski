//! Server-side frontend core for kamski (Rust reinterpretation, spec §7).
//!
//! This crate deliberately does not port JSX/Preact/hooks, hydration
//! execution, or Vite. It keeps the server-side contracts: page
//! declarations with combination validation, specificity routing over
//! `kamski_core::RoutePattern`, HTML generation with escaping, the
//! document/swap/spa navigation protocol, island markers with serialized
//! props, document assembly, static generation, and sitemap entry
//! collection.
//!
//! A component is a plain function `fn(&Props) -> Html`; a page's render
//! function receives a [`RenderCtx`] (props, params, island placement).
//! There are no proc macros.
//!
//! Also here: the static-file resolver (pure judgment over a supply
//! trait), config validation, the page-cache runtime over a backend
//! seam, form field metadata, and the generated TypeScript client,
//! generated directly from backend endpoint declarations
//! (`Endpoint::declaration` / `Router::declarations`) with only
//! the client function name supplied by the caller.
//!
//! Out of scope, explicitly: streaming rendering (no async boundary /
//! fallback patching), client-side hydration and navigation
//! execution, and markdown/frontmatter pages and feed rendering
//! (the content crate owns markdown and feeds; no duplicate here).
//! File writing for static generation is the caller's job;
//! [`Frontend::generate_static`] returns the rendered pages.

mod client_convert;
mod client_gen;
mod client_meta;
mod client_prelude;
mod client_types;
mod config;
mod ctx;
mod decl;
mod dispatch;
mod document;
mod form;
mod frontend;
mod head;
mod html;
mod island;
mod page;
mod page_cache;
mod page_cache_memory;
mod render;
mod serializer;
mod static_files;
mod static_gen;
mod static_path;

pub use client_gen::{generate_client, generate_client_from_router};
pub use client_meta::{ClientEndpoint, ClientGenOptions};
pub use config::{FrontendConfig, OpenApiConfig, validate_config};
pub use ctx::{LoadCtx, Navigation, PageError, RenderCtx, RenderMode};
pub use decl::{ChangeFreq, PageCache, Sitemap};
pub use document::Csp;
pub use form::{FormBodyKind, FormField, FormMetadata, collect_form_entries, form_metadata};
pub use frontend::{Frontend, FrontendBuilder};
pub use head::{Alternate, Head, Link, Meta};
pub use html::{
    Attr, Component, Element, Html, el, escape_attr, escape_text, escape_xml, fragment,
};
pub use island::{Island, Trigger};
pub use kamski_core::{DeclarationError, Method, ParamValue, Params, Request, Response, Value};
pub use page::{Layout, Page, PageBuilder};
pub use page_cache::{
    CacheDisposition, CacheServe, CachedPage, PageCacheBackend, PageCacheRuntime, RenderedPage,
    TagSnapshot, bypass_reason, cache_key,
};
pub use page_cache_memory::MemoryPageCacheBackend;
pub use serializer::{
    Decoded, MAX_SERIALIZE_DEPTH, SerializeError, decode_props, encode_tagged, encode_value,
};
pub use static_files::{
    HeaderRule, StaticAsset, StaticFileSource, StaticResolver, StaticResolverConfig,
};
pub use static_gen::{GenerationError, SitemapEntry, StaticPage};
pub use static_path::{mime_for_path, normalize_static_path};

pub(crate) fn declaration_error(message: String) -> DeclarationError {
    DeclarationError(message)
}

/// Validate an asset URL (script/style/client bundle): an absolute path
/// or an `https://` URL, with no whitespace, quotes, or control
/// characters that could break out of the attribute.
pub(crate) fn validate_asset_src(what: &str, src: &str) -> Result<(), DeclarationError> {
    let ok_shape = src.starts_with('/') && !src.starts_with("//") || src.starts_with("https://");
    let ok_chars = !src.is_empty()
        && src
            .chars()
            .all(|c| !c.is_control() && !matches!(c, ' ' | '"' | '\'' | '<' | '>' | '`'));
    if ok_shape && ok_chars {
        Ok(())
    } else {
        Err(declaration_error(format!(
            "{what} {src:?} is not a usable asset URL; use an absolute path \
             like \"/assets/app.js\" or an https:// URL without spaces or quotes"
        )))
    }
}
