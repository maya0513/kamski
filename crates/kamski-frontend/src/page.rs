//! Page and layout declarations with combination validation
//! (spec F-01, F-05).
//!
//! Combination table (anything else is a declaration error):
//!
//! | render | navigation | notes |
//! |---|---|---|
//! | static | document, swap | `static_paths` required when the path has params |
//! | server | document, swap | page cache declaration allowed here only |
//! | client | document, spa | `client_script` required; the server sends a shell plus initial props |
//!
//! `static_paths` is static-only, `client_script` is client-only, and
//! error pages (404/500) must be static or server: an error page that
//! needs client JavaScript cannot report the failure. A sitemap
//! declaration is allowed for every render mode.

use crate::ctx::{LoadCtx, Navigation, PageError, RenderCtx, RenderMode};
use crate::decl::{PageCache, Sitemap};
use crate::declaration_error;
use crate::head::Head;
use crate::html::Html;
use crate::validate_asset_src;
use kamski_core::{DeclarationError, Params, RoutePattern, Value};
use std::sync::Arc;

pub(crate) type LoadFn = Arc<dyn Fn(&LoadCtx) -> Result<Value, PageError> + Send + Sync>;
pub(crate) type RenderFn = Arc<dyn Fn(&RenderCtx) -> Result<Html, PageError> + Send + Sync>;
pub(crate) type HeadFn = Arc<dyn Fn(&Value) -> Result<Head, PageError> + Send + Sync>;
pub(crate) type StaticPathsFn = Arc<dyn Fn() -> Result<Vec<Params>, PageError> + Send + Sync>;

/// A layout wraps page content. Layout identity is the scope swap
/// navigation compares: pages sharing the same layout id list can swap
/// content without re-rendering the layout.
type LayoutFn = Arc<dyn Fn(&RenderCtx, Html) -> Result<Html, PageError> + Send + Sync>;

pub struct Layout {
    id: String,
    render: LayoutFn,
    head: Option<Head>,
}

impl Layout {
    pub fn new<F>(id: &str, render: F) -> Layout
    where
        F: Fn(&RenderCtx, Html) -> Result<Html, PageError> + Send + Sync + 'static,
    {
        Layout {
            id: id.to_string(),
            render: Arc::new(render),
            head: None,
        }
    }

    pub fn head(mut self, head: Head) -> Layout {
        self.head = Some(head);
        self
    }

    pub fn id(&self) -> &str {
        &self.id
    }

    pub(crate) fn head_value(&self) -> Option<&Head> {
        self.head.as_ref()
    }

    pub(crate) fn render(&self, ctx: &RenderCtx, content: Html) -> Result<Html, PageError> {
        (self.render)(ctx, content)
    }
}

pub struct Page {
    pub(crate) pattern: RoutePattern,
    pub(crate) render_mode: RenderMode,
    pub(crate) navigation: Navigation,
    pub(crate) layout_ids: Vec<String>,
    pub(crate) load: Option<LoadFn>,
    pub(crate) render: RenderFn,
    pub(crate) head: Option<Head>,
    pub(crate) head_fn: Option<HeadFn>,
    pub(crate) static_paths: Option<StaticPathsFn>,
    pub(crate) cache: Option<PageCache>,
    pub(crate) sitemap: Option<Sitemap>,
    pub(crate) client_script: Option<String>,
}

impl Page {
    pub fn builder(path: &str) -> PageBuilder {
        PageBuilder {
            path: path.to_string(),
            render_mode: RenderMode::Server,
            navigation: Navigation::Document,
            layout_ids: Vec::new(),
            load: None,
            render: None,
            head: None,
            head_fn: None,
            static_paths: None,
            cache: None,
            sitemap: None,
            client_script: None,
        }
    }

    pub fn path(&self) -> &str {
        self.pattern.as_str()
    }

    pub fn render_mode(&self) -> RenderMode {
        self.render_mode
    }

    pub fn navigation(&self) -> Navigation {
        self.navigation
    }

    pub fn layout_ids(&self) -> &[String] {
        &self.layout_ids
    }

    pub fn cache(&self) -> Option<&PageCache> {
        self.cache.as_ref()
    }
}

pub struct PageBuilder {
    path: String,
    render_mode: RenderMode,
    navigation: Navigation,
    layout_ids: Vec<String>,
    load: Option<LoadFn>,
    render: Option<RenderFn>,
    head: Option<Head>,
    head_fn: Option<HeadFn>,
    static_paths: Option<StaticPathsFn>,
    cache: Option<PageCache>,
    sitemap: Option<Sitemap>,
    client_script: Option<String>,
}

impl PageBuilder {
    pub fn render_mode(mut self, mode: RenderMode) -> PageBuilder {
        self.render_mode = mode;
        self
    }

    pub fn navigation(mut self, navigation: Navigation) -> PageBuilder {
        self.navigation = navigation;
        self
    }

    /// Append a layout, outermost first.
    pub fn layout(mut self, id: &str) -> PageBuilder {
        self.layout_ids.push(id.to_string());
        self
    }

    pub fn load<F>(mut self, load: F) -> PageBuilder
    where
        F: Fn(&LoadCtx) -> Result<Value, PageError> + Send + Sync + 'static,
    {
        self.load = Some(Arc::new(load));
        self
    }

    pub fn render<F>(mut self, render: F) -> PageBuilder
    where
        F: Fn(&RenderCtx) -> Result<Html, PageError> + Send + Sync + 'static,
    {
        self.render = Some(Arc::new(render));
        self
    }

    pub fn head(mut self, head: Head) -> PageBuilder {
        self.head = Some(head);
        self
    }

    /// Head computed from props (title/meta as a function of props,
    /// spec F-12). Merged over the static head when both are declared.
    pub fn head_fn<F>(mut self, head_fn: F) -> PageBuilder
    where
        F: Fn(&Value) -> Result<Head, PageError> + Send + Sync + 'static,
    {
        self.head_fn = Some(Arc::new(head_fn));
        self
    }

    /// Enumerate the concrete params of a static page (spec F-03).
    pub fn static_paths<F>(mut self, paths: F) -> PageBuilder
    where
        F: Fn() -> Result<Vec<Params>, PageError> + Send + Sync + 'static,
    {
        self.static_paths = Some(Arc::new(paths));
        self
    }

    pub fn cache(mut self, cache: PageCache) -> PageBuilder {
        self.cache = Some(cache);
        self
    }

    pub fn sitemap(mut self, sitemap: Sitemap) -> PageBuilder {
        self.sitemap = Some(sitemap);
        self
    }

    pub fn client_script(mut self, src: &str) -> PageBuilder {
        self.client_script = Some(src.to_string());
        self
    }

    pub fn build(self) -> Result<Page, DeclarationError> {
        let pattern = RoutePattern::parse(&self.path)?;
        let path = pattern.as_str().to_string();
        let fail = |cause: String, fix: &str| -> DeclarationError {
            declaration_error(format!("page {path:?}: {cause}; {fix}"))
        };
        let Some(render) = self.render else {
            return Err(fail(
                "no render function is declared".to_string(),
                "add .render(...) (load requires a render declaration)",
            ));
        };
        let navigation_ok = match self.render_mode {
            RenderMode::Static | RenderMode::Server => {
                matches!(self.navigation, Navigation::Document | Navigation::Swap)
            }
            RenderMode::Client => {
                matches!(self.navigation, Navigation::Document | Navigation::Spa)
            }
        };
        if !navigation_ok {
            return Err(fail(
                format!(
                    "render mode {:?} cannot use navigation {:?}",
                    self.render_mode.as_str(),
                    self.navigation.as_str()
                ),
                "static/server pages use document or swap; client pages \
                 use document or spa",
            ));
        }
        if self.static_paths.is_some() && self.render_mode != RenderMode::Static {
            return Err(fail(
                format!(
                    "static_paths is declared on a {:?} page",
                    self.render_mode.as_str()
                ),
                "static_paths belongs to static pages only",
            ));
        }
        if self.render_mode == RenderMode::Static
            && !pattern.all_param_names().is_empty()
            && self.static_paths.is_none()
        {
            return Err(fail(
                "a parameterized static page declares no static_paths".to_string(),
                "add .static_paths(...) enumerating every concrete path",
            ));
        }
        if self.cache.is_some() && self.render_mode != RenderMode::Server {
            return Err(fail(
                format!(
                    "a page cache is declared on a {:?} page",
                    self.render_mode.as_str()
                ),
                "page cache declarations belong to server pages only",
            ));
        }
        if let Some(cache) = &self.cache {
            cache.validate(&pattern)?;
        }
        match (&self.client_script, self.render_mode) {
            (None, RenderMode::Client) => {
                return Err(fail(
                    "a client page declares no client_script".to_string(),
                    "add .client_script(src) naming the shell bundle",
                ));
            }
            (Some(_), mode) if mode != RenderMode::Client => {
                return Err(fail(
                    format!("client_script is declared on a {:?} page", mode.as_str()),
                    "client_script belongs to client pages only",
                ));
            }
            (Some(src), _) => validate_asset_src("client_script", src)?,
            (None, _) => {}
        }
        let mut layout_ids: Vec<&str> = Vec::new();
        for id in &self.layout_ids {
            if id.trim().is_empty() || id.contains(',') {
                return Err(fail(
                    format!("layout id {id:?} is invalid"),
                    "layout ids are non-empty and contain no ',' (they \
                     travel in the swap layout-scope header)",
                ));
            }
            if layout_ids.contains(&id.as_str()) {
                return Err(fail(
                    format!("layout {id:?} is listed twice"),
                    "list each layout once, outermost first",
                ));
            }
            layout_ids.push(id);
        }
        if let Some(head) = &self.head {
            head.validate()?;
        }
        if let Some(sitemap) = &self.sitemap {
            sitemap.validate()?;
            if !sitemap.paths().is_empty() && self.render_mode == RenderMode::Static {
                return Err(fail(
                    "sitemap paths are declared on a static page".to_string(),
                    "static pages enumerate sitemap entries through static_paths",
                ));
            }
            if !sitemap.paths().is_empty() && pattern.all_param_names().is_empty() {
                return Err(fail(
                    "sitemap paths are declared on a paramless page".to_string(),
                    "a paramless page contributes its own path; drop the list",
                ));
            }
        }
        Ok(Page {
            pattern,
            render_mode: self.render_mode,
            navigation: self.navigation,
            layout_ids: self.layout_ids,
            load: self.load,
            render,
            head: self.head,
            head_fn: self.head_fn,
            static_paths: self.static_paths,
            cache: self.cache,
            sitemap: self.sitemap,
            client_script: self.client_script,
        })
    }
}
