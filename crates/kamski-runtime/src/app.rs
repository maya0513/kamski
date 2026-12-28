//! The integrated dispatch: the F-17 order as one pure
//! `Request -> Response` function (synchronous, like the rest of
//! the core; transport concerns — sockets, TLS, the client IP —
//! stay outside and arrive through `DispatchContext`).

use std::cell::RefCell;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use kamski_backend::{DispatchContext, Router};
use kamski_core::{DeclarationError, Method, Params, Request, Response, RoutePattern};
use kamski_frontend::{
    CacheDisposition, Frontend, PageCacheBackend, PageCacheRuntime, RenderedPage, StaticResolver,
};

use crate::builder::AppBuilder;
use crate::middleware::{Middleware, Next};
use crate::page_cache_adapter::StorePageCacheBackend;
use crate::site::SiteOrigin;

pub(crate) struct PageCacheWiring {
    pub(crate) runtime: PageCacheRuntime,
    pub(crate) backend: Arc<dyn PageCacheBackend>,
    /// Set when the backend is the stores adapter, for error
    /// inspection.
    pub(crate) adapter: Option<Arc<StorePageCacheBackend>>,
    pub(crate) clock: Arc<dyn Fn() -> u64 + Send + Sync>,
}

/// One assembled application. Build it with [`App::builder`];
/// dispatch is `&self` and safe to call concurrently.
pub struct App {
    pub(crate) router: Router,
    pub(crate) frontend: Option<Frontend>,
    pub(crate) static_files: Option<Arc<StaticResolver>>,
    pub(crate) middleware: Vec<(Option<String>, Arc<dyn Middleware>)>,
    pub(crate) site: Option<SiteOrigin>,
    pub(crate) page_cache: Option<PageCacheWiring>,
    /// Page patterns aligned with `frontend.pages()`, parsed once
    /// at build for page-cache matching.
    pub(crate) page_patterns: Vec<RoutePattern>,
}

impl App {
    pub fn builder() -> AppBuilder {
        AppBuilder::default()
    }

    /// Dispatch one request through the fixed order: health →
    /// endpoint → static → middleware → page.
    pub fn dispatch(&self, request: &Request) -> Response {
        self.dispatch_with_context(request, &DispatchContext::new())
    }

    /// As [`App::dispatch`], with transport facts (client IP,
    /// request id) for the endpoint step.
    pub fn dispatch_with_context(&self, request: &Request, context: &DispatchContext) -> Response {
        // Health and endpoints answer first, middleware never sees
        // them. `None` is the fallthrough: no endpoint binds this
        // path. A bound path with an unbound method, and CORS
        // preflight, answer inside the router (spec B-03/B-27).
        if let Some(response) = self.router.dispatch_fallthrough(request, context) {
            return response;
        }
        // Static files resolve before middleware runs, so the
        // middleware wraps the static response itself; a miss
        // leaves the page step as the terminal. Swap/spa requests
        // never receive static files — they ask for a page
        // fragment or props, and a file at that path is not it
        // (spec F-34). Non-GET/HEAD never receives one either.
        let static_response = self.resolve_static(request);
        let terminal = || match &static_response {
            Some(response) => response.clone(),
            None => self.page_response(request),
        };
        let mut response = self.run_middleware(0, request, &terminal);
        if request.method == Method::Head {
            // Each step already drops the HEAD body; this covers a
            // middleware that synthesized one. Content-Length, if
            // present, keeps describing the GET body.
            response.body.clear();
        }
        response
    }

    fn resolve_static(&self, request: &Request) -> Option<Response> {
        let resolver = self.static_files.as_ref()?;
        if !matches!(request.method, Method::Get | Method::Head)
            || request.header("x-kamski-swap") == Some("1")
            || request.header("x-kamski-spa") == Some("1")
        {
            return None;
        }
        // The supply trait is app code; its panic is a plain 500
        // through middleware, not a fallthrough to a page that
        // would mask the failure.
        match catch_unwind(AssertUnwindSafe(|| {
            resolver.resolve(request.method, &request.path)
        })) {
            Ok(response) => response,
            Err(_) => Some(plain_response(500, "Internal Server Error")),
        }
    }

    fn run_middleware(
        &self,
        index: usize,
        request: &Request,
        terminal: &dyn Fn() -> Response,
    ) -> Response {
        let Some((_, middleware)) = self.middleware.get(index) else {
            return terminal();
        };
        let mut next = Next::new(Box::new(|| {
            self.run_middleware(index + 1, request, terminal)
        }));
        match catch_unwind(AssertUnwindSafe(|| middleware.handle(request, &mut next))) {
            Ok(response) => response,
            Err(_) => plain_response(500, "Internal Server Error"),
        }
    }

    /// The page step: frontend dispatch, serving through the page
    /// cache when the matched page declares one. Without a
    /// frontend the terminal answer is the backend JSON 404, the
    /// shape a standalone router gives an unbound path.
    fn page_response(&self, request: &Request) -> Response {
        let Some(frontend) = &self.frontend else {
            return Response::error(404, "not_found");
        };
        if let Some(wiring) = &self.page_cache
            && matches!(request.method, Method::Get | Method::Head)
            && request.header("x-kamski-swap") != Some("1")
            && request.header("x-kamski-spa") != Some("1")
            && let Some((page_index, params)) = self.match_page(&request.path)
            && let Some(declaration) = frontend.pages()[page_index].cache()
        {
            return self.cached_page_response(wiring, frontend, declaration, &params, request);
        }
        frontend.dispatch(request)
    }

    /// Serve one cache-declared page. The render is the frontend's
    /// own dispatch, so load, layouts, islands, and error pages
    /// behave exactly as uncached — with two guards:
    ///
    /// - A response carrying a per-request CSP nonce is marked
    ///   `no-store` before the cache runtime sees it, so it is
    ///   served fresh and never stored; the marker is removed
    ///   again before the response leaves. A cached document must
    ///   not replay one visitor's nonce to the next.
    /// - HEAD renders as GET, because the cache runtime owns the
    ///   HEAD body drop and shares the GET entry; the frontend's
    ///   own HEAD drop would store an empty body. A load that
    ///   branches on HEAD versus GET therefore sees GET here.
    ///
    /// Dynamic cache tags have no channel through frontend
    /// dispatch, so only declared tags invalidate these entries.
    fn cached_page_response(
        &self,
        wiring: &PageCacheWiring,
        frontend: &Frontend,
        declaration: &kamski_frontend::PageCache,
        params: &Params,
        request: &Request,
    ) -> Response {
        let mut render_request = request.clone();
        render_request.method = Method::Get;
        // The cache-control values the nonce guard replaced, to
        // restore on the way out. `None` outer: guard did not run.
        let replaced: RefCell<Option<Vec<String>>> = RefCell::new(None);
        let served = wiring
            .runtime
            .serve(declaration, params, request, (wiring.clock)(), || {
                let mut response = frontend.dispatch(&render_request);
                if carries_nonce(&response) {
                    let original: Vec<String> = response
                        .headers
                        .iter()
                        .filter(|(name, _)| name.eq_ignore_ascii_case("cache-control"))
                        .map(|(_, value)| value.clone())
                        .collect();
                    response
                        .headers
                        .retain(|(name, _)| !name.eq_ignore_ascii_case("cache-control"));
                    response.set_header("cache-control", "no-store");
                    *replaced.borrow_mut() = Some(original);
                }
                Ok(RenderedPage::new(response))
            });
        match served {
            Ok(serve) => {
                let mut response = serve.response;
                if serve.disposition != CacheDisposition::Hit
                    && let Some(original) = replaced.into_inner()
                {
                    response
                        .headers
                        .retain(|(name, _)| !name.eq_ignore_ascii_case("cache-control"));
                    for value in original {
                        response.set_header("cache-control", value);
                    }
                }
                response
            }
            // Tag expansion failed (a param the declaration named
            // is missing or overlong): a declaration bug, answered
            // as the plain 500 a render failure gets, not masked
            // by an uncached render.
            Err(_) => plain_response(500, "Internal Server Error"),
        }
    }

    /// The winning page for a path, by the frontend's specificity
    /// rule (static > param > rest, ties by pattern text, spec
    /// F-04), replicated over the public page list so the cache
    /// step can find the declaration before rendering.
    fn match_page(&self, path: &str) -> Option<(usize, Params)> {
        let frontend = self.frontend.as_ref()?;
        let mut best: Option<(usize, Params, Vec<u8>)> = None;
        for (index, pattern) in self.page_patterns.iter().enumerate() {
            if let Some(params) = pattern.match_path(path) {
                let key = specificity_key(pattern.as_str());
                let better = match &best {
                    None => true,
                    Some((best_index, _, best_key)) => {
                        key < *best_key
                            || (key == *best_key
                                && frontend.pages()[index].path()
                                    < frontend.pages()[*best_index].path())
                    }
                };
                if better {
                    best = Some((index, params, key));
                }
            }
        }
        best.map(|(index, params, _)| (index, params))
    }

    /// Invalidate page-cache entries carrying any of `tags`. An
    /// app with no page-cache backend declared is a declaration
    /// error here rather than a silent no-op: the caller believed
    /// something was cached.
    pub fn bump_cache_tags(&self, tags: &[&str]) -> Result<(), DeclarationError> {
        let Some(wiring) = &self.page_cache else {
            return Err(DeclarationError(
                "bump_cache_tags on an app with no page-cache backend; declare \
                 one with AppBuilder::page_cache_store (and a cache declaration \
                 on the page), or drop the bump"
                    .to_string(),
            ));
        };
        let tags: Vec<String> = tags.iter().map(|tag| tag.to_string()).collect();
        wiring.backend.bump_tags(&tags);
        Ok(())
    }

    /// The most recent page-cache store failure, when the backend
    /// is the stores adapter. `None` for a direct frontend backend
    /// and for a healthy store.
    pub fn page_cache_last_error(&self) -> Option<String> {
        self.page_cache
            .as_ref()
            .and_then(|wiring| wiring.adapter.as_ref())
            .and_then(|adapter| adapter.last_error())
    }

    /// The one site declaration, if made.
    pub fn site_origin(&self) -> Option<&SiteOrigin> {
        self.site.as_ref()
    }

    /// An absolute URL on the declared site. Without a site
    /// declaration this is an error, never a relative URL and
    /// never derived from a request Host (spec B-34).
    pub fn absolute_url(&self, path: &str) -> Result<String, DeclarationError> {
        let Some(site) = &self.site else {
            return Err(DeclarationError(
                "no site is declared on this app, so no absolute URL can be \
                 built; declare one with AppBuilder::site instead of deriving \
                 an origin from the request Host header"
                    .to_string(),
            ));
        };
        site.absolute_url(path)
    }

    /// The backend router, for OpenAPI generation, shutdown, and
    /// the other router-level declarations.
    pub fn router(&self) -> &Router {
        &self.router
    }

    pub fn frontend(&self) -> Option<&Frontend> {
        self.frontend.as_ref()
    }
}

/// Whether a rendered document carries a per-request CSP nonce,
/// in the policy header or stamped on a script tag. The body scan
/// covers a policy with no directives left, where the header is
/// absent but script tags still carry the nonce. A false positive
/// (page content mentioning `nonce="`) only loses caching.
fn carries_nonce(response: &Response) -> bool {
    if let Some(policy) = response.header("content-security-policy")
        && policy.contains("'nonce-")
    {
        return true;
    }
    response
        .body
        .windows(b"nonce=\"".len())
        .any(|window| window == b"nonce=\"")
}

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

pub(crate) fn plain_response(status: u16, text: &str) -> Response {
    Response {
        status,
        headers: vec![
            (
                "content-type".to_string(),
                "text/plain; charset=utf-8".to_string(),
            ),
            ("content-length".to_string(), text.len().to_string()),
        ],
        body: text.as_bytes().to_vec(),
    }
}

pub(crate) fn system_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
