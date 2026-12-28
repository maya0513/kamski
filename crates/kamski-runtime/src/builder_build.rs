//! [`AppBuilder::build`]: distribution of the cross-cutting
//! declarations into the parts, and the conflict checks between
//! them. Kept apart from the declaration surface so each file
//! stays readable.

use std::sync::Arc;

use kamski_core::{DeclarationError, Method, RoutePattern};
use kamski_frontend::{PageCacheBackend, PageCacheRuntime, StaticResolver};
use kamski_stores::check_scope;

use crate::app::{App, PageCacheWiring, system_now_ms};
use crate::builder::{AppBuilder, FrontendInput, PageCacheInput, StaticInput};
use crate::page_cache_adapter::StorePageCacheBackend;

impl AppBuilder {
    pub fn build(self) -> Result<App, DeclarationError> {
        if let Some(conflict) = self.conflicts.into_iter().next() {
            return Err(DeclarationError(conflict));
        }
        let site = match self.site {
            Some(site) => Some(site?),
            None => None,
        };

        // Middleware names are unique where declared.
        let mut names: Vec<&str> = Vec::new();
        for (name, _) in &self.middleware {
            if let Some(name) = name {
                if name.trim().is_empty() || names.contains(&name.as_str()) {
                    return Err(DeclarationError(format!(
                        "middleware name {name:?} is empty or declared twice; \
                         name each layer once, or declare it unnamed"
                    )));
                }
                names.push(name);
            }
        }

        // Router: register the endpoints declared here onto the
        // (possibly prebuilt) router first, so the conflict
        // checks below read back every endpoint the app will
        // dispatch through `Router::declarations` (spec B-53) —
        // no endpoint is invisible to the checks, and no pattern
        // is declared twice.
        let mut router = self.router.unwrap_or_default();
        for endpoint in self.endpoints {
            router.register(endpoint)?;
        }
        // Endpoint patterns for the checks, one entry per path
        // with every method bound to it.
        let mut patterns: Vec<(String, Vec<Method>)> = Vec::new();
        for declaration in router.declarations() {
            match patterns
                .iter_mut()
                .find(|(path, _)| *path == declaration.path)
            {
                Some((_, methods)) => {
                    if !methods.contains(&declaration.method) {
                        methods.push(declaration.method);
                    }
                }
                None => patterns.push((declaration.path, vec![declaration.method])),
            }
        }
        let parsed_patterns: Vec<(RoutePattern, Vec<Method>)> = patterns
            .iter()
            .map(|(pattern, methods)| {
                RoutePattern::parse(pattern).map(|parsed| (parsed, methods.clone()))
            })
            .collect::<Result<_, _>>()?;

        // Health declared here is applied to the router (which
        // refuses a health path a registered endpoint matches)
        // and its paths join the page check below. Health
        // declared directly on a prebuilt router exposes no
        // paths to check against pages; see the builder module
        // note.
        let health_paths: Vec<String> = match self.health {
            Some(health) => {
                let paths = vec![health.liveness_path.clone(), health.readiness_path.clone()];
                router.health(health)?;
                paths
            }
            None => Vec::new(),
        };
        if let Some(site) = &site {
            if let Some(existing) = router.site_origin()
                && existing.origin() != site.origin()
            {
                return Err(DeclarationError(format!(
                    "site origin is declared as {:?} on the app and {:?} on \
                     the backend router; declare it once, on the app builder, \
                     and let the runtime distribute it",
                    site.origin(),
                    existing.origin()
                )));
            }
            router.site(site.backend_site());
        }

        // Frontend: distribute site and endpoint patterns into a
        // builder; a prebuilt frontend cannot receive the site.
        let frontend = match self.frontend {
            Some(FrontendInput::Built(frontend)) => {
                if let Some(site) = &site {
                    return Err(DeclarationError(format!(
                        "site origin {:?} is declared on the app but the \
                         frontend is prebuilt, so the origin cannot reach its \
                         canonical/hreflang resolution; pass the frontend \
                         through AppBuilder::frontend_builder, or drop the app \
                         site declaration and declare the origin on each part",
                        site.origin()
                    )));
                }
                Some(frontend)
            }
            Some(FrontendInput::Builder(mut builder)) => {
                if let Some(site) = &site {
                    builder = builder.site_origin(site.frontend_origin());
                }
                for (pattern, methods) in &patterns {
                    builder = builder.endpoint(pattern, methods)?;
                }
                Some(builder.build()?)
            }
            None => None,
        };

        // Page patterns, parsed once; conflict checks against
        // health paths and endpoint shapes.
        let mut page_patterns: Vec<RoutePattern> = Vec::new();
        if let Some(frontend) = &frontend {
            for page in frontend.pages() {
                page_patterns.push(RoutePattern::parse(page.path()).map_err(|error| {
                    DeclarationError(format!("page {:?}: {error}", page.path()))
                })?);
            }
            for (index, page) in frontend.pages().iter().enumerate() {
                for health_path in &health_paths {
                    if page_patterns[index].match_path(health_path).is_some() {
                        return Err(DeclarationError(format!(
                            "health path {health_path:?} is matched by page \
                             {:?}; health answers before pages, so the page \
                             would never render there — move one of them",
                            page.path()
                        )));
                    }
                }
                for (pattern, methods) in &parsed_patterns {
                    if methods
                        .iter()
                        .any(|m| matches!(m, Method::Get | Method::Head))
                        && pattern_shape(pattern.as_str()) == pattern_shape(page.path())
                    {
                        return Err(DeclarationError(format!(
                            "endpoint {:?} conflicts with page {:?}: a GET or \
                             HEAD endpoint and a page cannot share a path shape, \
                             because the endpoint answers first and the page \
                             would never render; rename one of them",
                            pattern.as_str(),
                            page.path()
                        )));
                    }
                }
            }
        }
        // Static resolver.
        let static_files = match self.static_input {
            Some(StaticInput::Source { source, config }) => {
                let config = self.static_config.unwrap_or(config);
                Some(Arc::new(StaticResolver::new(source, config)?))
            }
            Some(StaticInput::Resolver(resolver)) => {
                if self.static_config.is_some() {
                    return Err(DeclarationError(
                        "static resolver config is declared alongside a prebuilt \
                         static resolver; configure the resolver where it is \
                         built, or declare a static source instead"
                            .to_string(),
                    ));
                }
                Some(resolver)
            }
            None => {
                if self.static_config.is_some() {
                    return Err(DeclarationError(
                        "static resolver config is declared with no static \
                         source; declare AppBuilder::static_source, or drop \
                         the config"
                            .to_string(),
                    ));
                }
                None
            }
        };

        // Page cache: backend and cache-declared pages must come
        // together; neither is allowed to be inert.
        let cache_pages: Vec<&str> = frontend
            .as_ref()
            .map(|frontend| {
                frontend
                    .pages()
                    .iter()
                    .filter(|page| page.cache().is_some())
                    .map(|page| page.path())
                    .collect()
            })
            .unwrap_or_default();
        let page_cache = match self.page_cache {
            Some(input) => {
                if cache_pages.is_empty() {
                    return Err(DeclarationError(
                        "a page-cache backend is declared but no page declares \
                         a cache; declare PageCache on the pages to cache, or \
                         drop the backend so the declaration is not inert"
                            .to_string(),
                    ));
                }
                let (backend, adapter): (Arc<dyn PageCacheBackend>, _) = match input {
                    PageCacheInput::Store(store) => {
                        if let Some(expected) = self.page_cache_scope {
                            check_scope("page cache store", expected, store.scope())?;
                        }
                        let adapter = Arc::new(StorePageCacheBackend::new(store));
                        (adapter.clone(), Some(adapter))
                    }
                    PageCacheInput::Backend(backend) => {
                        if self.page_cache_scope.is_some() {
                            return Err(DeclarationError(
                                "page cache expected scope is declared with a \
                                 frontend backend, which declares no scope; \
                                 declare the scope with AppBuilder::\
                                 page_cache_store, or drop it"
                                    .to_string(),
                            ));
                        }
                        (backend, None)
                    }
                };
                Some(PageCacheWiring {
                    runtime: PageCacheRuntime::new(backend.clone()),
                    backend,
                    adapter,
                    clock: self
                        .page_cache_clock
                        .unwrap_or_else(|| Arc::new(system_now_ms)),
                })
            }
            None => {
                if let Some(page) = cache_pages.first() {
                    return Err(DeclarationError(format!(
                        "page {page:?} declares a page cache but the app \
                         declares no page-cache backend, so the declaration \
                         would be inert; declare AppBuilder::page_cache_store, \
                         or drop the cache declaration from the page"
                    )));
                }
                if self.page_cache_scope.is_some() || self.page_cache_clock.is_some() {
                    return Err(DeclarationError(
                        "page cache scope or clock is declared with no \
                         page-cache backend; declare AppBuilder::\
                         page_cache_store, or drop them"
                            .to_string(),
                    ));
                }
                None
            }
        };

        Ok(App {
            router,
            frontend,
            static_files,
            middleware: self.middleware,
            site,
            page_cache,
            page_patterns,
        })
    }
}

/// Pattern shape with param names erased: `/a/[x]` and `/a/[y]`
/// share a shape and therefore conflict (spec F-26).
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
