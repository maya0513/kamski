//! [`AppBuilder`]: the one declaration surface for the parts no
//! single crate owns — site, health, static source, middleware,
//! page-cache store — plus the conflict checks between backend,
//! frontend, and those declarations (spec F-17/F-26, B-38, X-01).
//!
//! The conflict checks see every endpoint the app will dispatch:
//! endpoints registered here and endpoints already on a prebuilt
//! router alike, read back through `Router::declarations`
//! (spec B-53). There is no separate pattern declaration to keep
//! in sync with the router.
//!
//! Two seams remain worth knowing before declaring:
//!
//! - Health paths. The router does not expose the health paths
//!   declared on it, so health declared directly on a prebuilt
//!   router cannot be checked against pages here (the router
//!   itself still refuses a health path an endpoint matches, and
//!   an endpoint matching a declared health path). Declare
//!   health through [`AppBuilder::health`] so the page check
//!   covers it.
//! - Prebuilt parts. A site declaration distributes to the
//!   frontend only through [`AppBuilder::frontend_builder`]; with
//!   a prebuilt [`Frontend`] it cannot be injected or verified,
//!   so the combination is a declaration error. A static resolver
//!   declared on the frontend builder is not detectable from here
//!   and must not be combined with the app static source: the app
//!   owns the static step, before middleware.

use std::sync::Arc;

use kamski_backend::{Endpoint, Health, Router};
use kamski_core::DeclarationError;
use kamski_frontend::{
    Frontend, FrontendBuilder, PageCacheBackend, StaticFileSource, StaticResolver,
    StaticResolverConfig,
};
use kamski_stores::{PageCacheStore, Scope};

use crate::middleware::Middleware;
use crate::site::SiteOrigin;

pub(crate) enum FrontendInput {
    Built(Frontend),
    Builder(FrontendBuilder),
}

pub(crate) enum StaticInput {
    Source {
        source: Arc<dyn StaticFileSource>,
        config: StaticResolverConfig,
    },
    Resolver(Arc<StaticResolver>),
}

pub(crate) enum PageCacheInput {
    Store(Arc<dyn PageCacheStore>),
    Backend(Arc<dyn PageCacheBackend>),
}

#[derive(Default)]
pub struct AppBuilder {
    pub(crate) router: Option<Router>,
    pub(crate) endpoints: Vec<Endpoint>,
    pub(crate) frontend: Option<FrontendInput>,
    pub(crate) health: Option<Health>,
    pub(crate) site: Option<Result<SiteOrigin, DeclarationError>>,
    pub(crate) static_input: Option<StaticInput>,
    pub(crate) static_config: Option<StaticResolverConfig>,
    pub(crate) middleware: Vec<(Option<String>, Arc<dyn Middleware>)>,
    pub(crate) page_cache: Option<PageCacheInput>,
    pub(crate) page_cache_scope: Option<Scope>,
    pub(crate) page_cache_clock: Option<Arc<dyn Fn() -> u64 + Send + Sync>>,
    pub(crate) conflicts: Vec<String>,
}

impl AppBuilder {
    fn declare_once<T>(&mut self, slot: &mut Option<T>, what: &str, value: T) {
        if slot.is_some() {
            self.conflicts.push(format!(
                "{what} is declared twice on the app builder; keep one \
                 declaration so the app has one {what}"
            ));
        } else {
            *slot = Some(value);
        }
    }

    /// The backend router, prebuilt. Its registered endpoints
    /// join the conflict checks through `Router::declarations`,
    /// exactly like endpoints registered here; health declared
    /// on it is the one exception (see the module note).
    /// Defaults to an empty router.
    pub fn router(mut self, router: Router) -> AppBuilder {
        let mut slot = self.router.take();
        self.declare_once(&mut slot, "backend router", router);
        self.router = slot;
        self
    }

    /// Register one endpoint with the app: registered on the
    /// router at build, then read back with the router's other
    /// endpoints for the page/health conflict checks.
    pub fn endpoint(mut self, endpoint: Endpoint) -> AppBuilder {
        self.endpoints.push(endpoint);
        self
    }

    /// A prebuilt frontend. A site declaration cannot reach it
    /// (see the module note); declare the frontend through
    /// [`AppBuilder::frontend_builder`] when the app declares a
    /// site.
    pub fn frontend(mut self, frontend: Frontend) -> AppBuilder {
        let mut slot = self.frontend.take();
        self.declare_once(&mut slot, "frontend", FrontendInput::Built(frontend));
        self.frontend = slot;
        self
    }

    /// The frontend as its builder, so the app can distribute the
    /// site origin and endpoint patterns into it before building.
    /// Do not also set `site_origin` or `static_files` on this
    /// builder: the app owns both, and a second declaration there
    /// cannot be detected from here.
    pub fn frontend_builder(mut self, frontend: FrontendBuilder) -> AppBuilder {
        let mut slot = self.frontend.take();
        self.declare_once(&mut slot, "frontend", FrontendInput::Builder(frontend));
        self.frontend = slot;
        self
    }

    /// Health declaration (spec B-38), applied to the router and
    /// checked against page patterns: health answers before
    /// endpoints and pages, so a health path a page matches is a
    /// declaration error.
    pub fn health(mut self, health: Health) -> AppBuilder {
        let mut slot = self.health.take();
        self.declare_once(&mut slot, "health", health);
        self.health = slot;
        self
    }

    /// The one site declaration, distributed to the backend
    /// router and the frontend builder. A router that already
    /// declares a different site is a declaration error, not an
    /// override.
    pub fn site(mut self, site: SiteOrigin) -> AppBuilder {
        let mut slot = self.site.take();
        self.declare_once(&mut slot, "site origin", Ok(site));
        self.site = slot;
        self
    }

    /// [`AppBuilder::site`] from the origin string; a malformed
    /// origin is reported at build with the other declarations.
    pub fn site_origin(mut self, origin: &str) -> AppBuilder {
        let mut slot = self.site.take();
        self.declare_once(&mut slot, "site origin", SiteOrigin::parse(origin));
        self.site = slot;
        self
    }

    /// The static file supply (spec F-19): exact candidate path
    /// in, asset or miss out. The app builds the resolver and
    /// owns the static step of the dispatch order.
    pub fn static_source(mut self, source: Arc<dyn StaticFileSource>) -> AppBuilder {
        let mut slot = self.static_input.take();
        self.declare_once(
            &mut slot,
            "static files",
            StaticInput::Source {
                source,
                config: StaticResolverConfig::default(),
            },
        );
        self.static_input = slot;
        self
    }

    /// Resolver configuration (probe-cache cap, default max-age,
    /// header rules) for [`AppBuilder::static_source`].
    pub fn static_config(mut self, config: StaticResolverConfig) -> AppBuilder {
        let mut slot = self.static_config.take();
        self.declare_once(&mut slot, "static resolver config", config);
        self.static_config = slot;
        self
    }

    /// A prebuilt static resolver, instead of a source.
    pub fn static_resolver(mut self, resolver: Arc<StaticResolver>) -> AppBuilder {
        let mut slot = self.static_input.take();
        self.declare_once(&mut slot, "static files", StaticInput::Resolver(resolver));
        self.static_input = slot;
        self
    }

    /// One middleware layer. Layers run outermost first in
    /// declaration order.
    pub fn middleware<M>(mut self, middleware: M) -> AppBuilder
    where
        M: Middleware + 'static,
    {
        self.middleware.push((None, Arc::new(middleware)));
        self
    }

    /// One named middleware layer. Names must be unique, so a
    /// layer declared twice by accident is a declaration error
    /// rather than a double application.
    pub fn middleware_named<M>(mut self, name: &str, middleware: M) -> AppBuilder
    where
        M: Middleware + 'static,
    {
        self.middleware
            .push((Some(name.to_string()), Arc::new(middleware)));
        self
    }

    /// The page-cache store (spec S-09), adapted behind the
    /// frontend seam. Requires at least one cache-declared page;
    /// a cache-declared page without this declaration is likewise
    /// an error, never an inert cache declaration.
    pub fn page_cache_store(mut self, store: Arc<dyn PageCacheStore>) -> AppBuilder {
        let mut slot = self.page_cache.take();
        self.declare_once(&mut slot, "page cache", PageCacheInput::Store(store));
        self.page_cache = slot;
        self
    }

    /// A frontend page-cache backend directly (for example the
    /// frontend memory backend), instead of a store.
    pub fn page_cache_backend(mut self, backend: Arc<dyn PageCacheBackend>) -> AppBuilder {
        let mut slot = self.page_cache.take();
        self.declare_once(&mut slot, "page cache", PageCacheInput::Backend(backend));
        self.page_cache = slot;
        self
    }

    /// The scope the page-cache store is expected to declare
    /// (spec S-01); a store declaring another scope is rejected
    /// at build. Only meaningful with
    /// [`AppBuilder::page_cache_store`].
    pub fn page_cache_expected_scope(mut self, scope: Scope) -> AppBuilder {
        let mut slot = self.page_cache_scope.take();
        self.declare_once(&mut slot, "page cache expected scope", scope);
        self.page_cache_scope = slot;
        self
    }

    /// The clock page-cache serving reads `now_ms` from. Defaults
    /// to system time; it must be the same epoch-ms source as the
    /// store's clock.
    pub fn page_cache_clock<F>(mut self, clock: F) -> AppBuilder
    where
        F: Fn() -> u64 + Send + Sync + 'static,
    {
        let mut slot = self.page_cache_clock.take();
        self.declare_once(
            &mut slot,
            "page cache clock",
            Arc::new(clock) as Arc<dyn Fn() -> u64 + Send + Sync>,
        );
        self.page_cache_clock = slot;
        self
    }
}
