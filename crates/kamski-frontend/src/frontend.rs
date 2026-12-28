//! The frontend registry: pages, layouts, islands, error pages, and
//! site configuration, validated as one declaration (spec F-02, F-04).
//!
//! Routing specificity is static > param > rest, compared segment by
//! segment; an exact end beats a rest segment, and remaining ties
//! break by pattern text. Two pages whose patterns have the same
//! shape (differing only in param names) conflict and are a
//! declaration error, as is a GET/HEAD endpoint pattern that overlaps
//! a page pattern's shape. Non-GET endpoints coexist with pages.

use crate::ctx::RenderMode;
use crate::declaration_error;
use crate::document::Csp;
use crate::head::{Head, valid_lang_tag};
use crate::island::{Island, IslandRegistry};
use crate::page::{Layout, Page};
use crate::static_files::StaticResolver;
use crate::validate_asset_src;
use kamski_core::{DeclarationError, Method, Params, RoutePattern};
use std::sync::Arc;

pub(crate) struct Config {
    pub(crate) lang: String,
    pub(crate) site_origin: Option<String>,
    pub(crate) default_head: Head,
    pub(crate) navigation_script: Option<String>,
    pub(crate) csp: Option<Csp>,
    pub(crate) nonce_source: Option<Arc<dyn Fn() -> String + Send + Sync>>,
}

pub struct Frontend {
    pub(crate) pages: Vec<Page>,
    pub(crate) not_found_page: Option<Page>,
    pub(crate) error_page: Option<Page>,
    pub(crate) layouts: Vec<Layout>,
    pub(crate) islands: IslandRegistry,
    pub(crate) static_files: Option<Arc<StaticResolver>>,
    pub(crate) config: Config,
}

impl Frontend {
    pub fn builder() -> FrontendBuilder {
        FrontendBuilder {
            pages: Vec::new(),
            not_found_page: None,
            error_page: None,
            layouts: Vec::new(),
            islands: Vec::new(),
            endpoints: Vec::new(),
            static_files: None,
            lang: "en".to_string(),
            site_origin: None,
            default_head: Head::new(),
            navigation_script: None,
            csp: Some(Csp::default_policy()),
            nonce_source: None,
        }
    }

    pub fn pages(&self) -> &[Page] {
        &self.pages
    }

    pub(crate) fn layout(&self, id: &str) -> Option<&Layout> {
        self.layouts.iter().find(|layout| layout.id() == id)
    }

    /// The winning page for a path, by specificity.
    pub(crate) fn match_page(&self, path: &str) -> Option<(&Page, Params)> {
        let mut best: Option<(&Page, Params, Vec<u8>)> = None;
        for page in &self.pages {
            if let Some(params) = page.pattern.match_path(path) {
                let key = specificity_key(page.pattern.as_str());
                let better = match &best {
                    None => true,
                    Some((best_page, _, best_key)) => {
                        key < *best_key || (key == *best_key && page.path() < best_page.path())
                    }
                };
                if better {
                    best = Some((page, params, key));
                }
            }
        }
        best.map(|(page, params, _)| (page, params))
    }
}

/// Segment ranks: exact end (0) < static (1) < param (2) < rest (3).
/// Compared lexicographically, so a static segment beats a param at
/// the first position where two patterns differ.
fn specificity_key(pattern: &str) -> Vec<u8> {
    let mut key: Vec<u8> = pattern
        .split('/')
        .filter(|segment| !segment.is_empty())
        .map(|segment| {
            if segment.starts_with("[...") {
                3
            } else if segment.starts_with('[') {
                2
            } else {
                1
            }
        })
        .collect();
    key.push(0);
    key
}

/// Pattern shape with param names erased: `/a/[x]` and `/a/[y]` share
/// a shape and therefore conflict.
fn pattern_shape(pattern: &str) -> String {
    pattern
        .split('/')
        .map(|segment| {
            if segment.starts_with("[...") {
                "[...]"
            } else if segment.starts_with('[') {
                "[]"
            } else {
                segment
            }
        })
        .collect::<Vec<_>>()
        .join("/")
}

pub struct FrontendBuilder {
    pages: Vec<Page>,
    not_found_page: Option<Page>,
    error_page: Option<Page>,
    layouts: Vec<Layout>,
    islands: Vec<Island>,
    endpoints: Vec<(RoutePattern, Vec<Method>)>,
    lang: String,
    site_origin: Option<String>,
    default_head: Head,
    navigation_script: Option<String>,
    csp: Option<Csp>,
    nonce_source: Option<Arc<dyn Fn() -> String + Send + Sync>>,
    static_files: Option<Arc<StaticResolver>>,
}

impl FrontendBuilder {
    pub fn page(mut self, page: Page) -> FrontendBuilder {
        self.pages.push(page);
        self
    }

    /// The 404 page. Its path is conventional (`/404`); it renders for
    /// unknown paths and `PageError::NotFound`, with status 404.
    pub fn not_found_page(mut self, page: Page) -> FrontendBuilder {
        self.not_found_page = Some(page);
        self
    }

    /// The 500 page, rendered for render/load failures with status 500.
    pub fn error_page(mut self, page: Page) -> FrontendBuilder {
        self.error_page = Some(page);
        self
    }

    pub fn layout(mut self, layout: Layout) -> FrontendBuilder {
        self.layouts.push(layout);
        self
    }

    pub fn island(mut self, island: Island) -> FrontendBuilder {
        self.islands.push(island);
        self
    }

    /// Declare a backend endpoint pattern for conflict checking only:
    /// a GET or HEAD endpoint may not share a shape with a page.
    pub fn endpoint(
        mut self,
        pattern: &str,
        methods: &[Method],
    ) -> Result<FrontendBuilder, DeclarationError> {
        self.endpoints
            .push((RoutePattern::parse(pattern)?, methods.to_vec()));
        Ok(self)
    }

    pub fn lang(mut self, lang: &str) -> FrontendBuilder {
        self.lang = lang.to_string();
        self
    }

    /// Site origin for canonical/hreflang/sitemap resolution, e.g.
    /// `https://example.com`. Origin only: no path, query, or
    /// userinfo; never derived from the request Host header.
    pub fn site_origin(mut self, origin: &str) -> FrontendBuilder {
        self.site_origin = Some(origin.trim_end_matches('/').to_string());
        self
    }

    pub fn default_head(mut self, head: Head) -> FrontendBuilder {
        self.default_head = head;
        self
    }

    /// The client navigation runtime bundle. When declared it is
    /// injected into every document, because the page that *starts* a
    /// swap/spa navigation is the one that needs it.
    pub fn navigation_script(mut self, src: &str) -> FrontendBuilder {
        self.navigation_script = Some(src.to_string());
        self
    }

    /// Replace the CSP policy, or pass `None` to send no policy.
    pub fn csp(mut self, csp: Option<Csp>) -> FrontendBuilder {
        self.csp = csp;
        self
    }

    /// Nonce generator seam: called once per HTML dispatch. The
    /// caller supplies CSPRNG output (128 bits, base64url).
    pub fn nonce_source<F>(mut self, source: F) -> FrontendBuilder
    where
        F: Fn() -> String + Send + Sync + 'static,
    {
        self.nonce_source = Some(Arc::new(source));
        self
    }

    /// Serve static files through this resolver. In dispatch order
    /// (spec F-17) a resolved static file answers before middleware
    /// and pages; a miss falls through. Endpoint dispatch and health
    /// checks belong to the integrating runtime and run before this.
    pub fn static_files(mut self, resolver: Arc<StaticResolver>) -> FrontendBuilder {
        self.static_files = Some(resolver);
        self
    }

    pub fn build(self) -> Result<Frontend, DeclarationError> {
        if !valid_lang_tag(&self.lang) {
            return Err(declaration_error(format!(
                "document lang {:?} is not a language tag; use a tag \
                 like \"ja\" or \"en-US\"",
                self.lang
            )));
        }
        if let Some(origin) = &self.site_origin {
            validate_site_origin(origin)?;
        }
        self.default_head.validate()?;
        if let Some(src) = &self.navigation_script {
            validate_asset_src("navigation_script", src)?;
        }
        if let Some(csp) = &self.csp {
            csp.validate()?;
        }
        // Layouts: unique ids, valid heads.
        let mut layout_ids: Vec<&str> = Vec::new();
        for layout in &self.layouts {
            if layout.id().trim().is_empty() || layout.id().contains(',') {
                return Err(declaration_error(format!(
                    "layout id {:?} is invalid; layout ids are non-empty \
                     and contain no ','",
                    layout.id()
                )));
            }
            if layout_ids.contains(&layout.id()) {
                return Err(declaration_error(format!(
                    "layout {:?} is registered twice; keep one declaration",
                    layout.id()
                )));
            }
            layout_ids.push(layout.id());
            if let Some(head) = layout.head_value() {
                head.validate()?;
            }
        }
        // Islands: unique names, valid declarations.
        let mut island_names: Vec<&str> = Vec::new();
        for island in &self.islands {
            island.validate()?;
            if island_names.contains(&island.name()) {
                return Err(declaration_error(format!(
                    "island {:?} is registered twice; keep one declaration",
                    island.name()
                )));
            }
            island_names.push(island.name());
        }
        // Pages: shape conflicts, layout references, sitemap paths.
        let all_pages = self
            .pages
            .iter()
            .chain(self.not_found_page.iter())
            .chain(self.error_page.iter());
        let mut shapes: Vec<(String, &str)> = Vec::new();
        for page in all_pages {
            let shape = pattern_shape(page.path());
            if let Some((_, other)) = shapes.iter().find(|(s, _)| *s == shape) {
                return Err(declaration_error(format!(
                    "pages {other:?} and {:?} conflict: their patterns \
                     have the same shape, so routing cannot choose \
                     between them; remove or rename one",
                    page.path()
                )));
            }
            shapes.push((shape, page.path()));
            for id in page.layout_ids() {
                if !layout_ids.contains(&id.as_str()) {
                    return Err(declaration_error(format!(
                        "page {:?} uses layout {id:?} which is not \
                         registered; register it on the frontend builder",
                        page.path()
                    )));
                }
            }
            if let Some(sitemap) = &page.sitemap {
                for path in sitemap.paths() {
                    if page.pattern.match_path(path).is_none() {
                        return Err(declaration_error(format!(
                            "sitemap path {path:?} does not match page \
                             pattern {:?}; declare paths the page serves",
                            page.path()
                        )));
                    }
                }
            }
        }
        for (what, page) in [("404", &self.not_found_page), ("500", &self.error_page)] {
            if let Some(page) = page
                && page.render_mode == RenderMode::Client
            {
                return Err(declaration_error(format!(
                    "the {what} error page {:?} uses render mode \
                     \"client\"; error pages must render on the server \
                     (static or server)",
                    page.path()
                )));
            }
        }
        // Endpoint conflicts: GET/HEAD only.
        for (pattern, methods) in &self.endpoints {
            if !methods
                .iter()
                .any(|m| matches!(m, Method::Get | Method::Head))
            {
                continue;
            }
            let shape = pattern_shape(pattern.as_str());
            if let Some((_, page_path)) = shapes.iter().find(|(s, _)| *s == shape) {
                return Err(declaration_error(format!(
                    "endpoint {:?} conflicts with page {page_path:?}: a \
                     GET endpoint and a page cannot share a path shape",
                    pattern.as_str()
                )));
            }
        }
        Ok(Frontend {
            pages: self.pages,
            not_found_page: self.not_found_page,
            error_page: self.error_page,
            layouts: self.layouts,
            islands: IslandRegistry::new(self.islands),
            static_files: self.static_files,
            config: Config {
                lang: self.lang,
                site_origin: self.site_origin,
                default_head: self.default_head,
                navigation_script: self.navigation_script,
                csp: self.csp,
                nonce_source: self.nonce_source,
            },
        })
    }
}

fn validate_site_origin(origin: &str) -> Result<(), DeclarationError> {
    let rest = origin
        .strip_prefix("https://")
        .or_else(|| origin.strip_prefix("http://"));
    let valid = match rest {
        Some(authority) => {
            !authority.is_empty()
                && !authority.contains(['/', '?', '#', '@', ' '])
                && !authority.chars().any(char::is_control)
        }
        None => false,
    };
    if valid {
        Ok(())
    } else {
        Err(declaration_error(format!(
            "site origin {origin:?} must be an http(s) origin like \
             \"https://example.com\" with no path, query, or userinfo"
        )))
    }
}
