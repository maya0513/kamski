//! Integrated runtime for kamski (Rust core): one [`App`] owns the
//! dispatch order of spec F-17 over the backend router, the static
//! resolver, middleware, and the frontend:
//!
//! 1. health (liveness/readiness, GET/HEAD, exact path)
//! 2. endpoint dispatch — a bound path answers here, including the
//!    JSON 404 for an unbound method and CORS preflight; middleware
//!    never sees these responses
//! 3. static files (GET/HEAD only, suppressed for swap/spa requests)
//! 4. middleware, outermost first; it wraps the static response when
//!    one resolved and the page response otherwise, and may
//!    short-circuit either
//! 5. page rendering (including the 404/500 pages and the swap/spa
//!    protocol), with page-cache serving for cache-declared pages
//!
//! Steps 1–2 are the backend router's fallthrough dispatch (spec
//! B-03/B-46): a path no endpoint binds falls through to step 3, a
//! bound path with an unbound method is the backend JSON 404 and
//! does not fall through to a page. Everything else — the order
//! itself, the fallthrough rules, and the declaration conflicts
//! between the parts — is owned here, not by the caller. The
//! endpoint side of those checks is complete: every endpoint on
//! the router, prebuilt or registered here, is read back through
//! `Router::declarations`. Health paths declared directly on a
//! prebuilt router are the one exception — the router does not
//! expose them, so declare health on the app builder to have it
//! checked against pages.
//!
//! Cross-cutting declarations have one home on [`AppBuilder`]: the
//! site origin ([`SiteOrigin`], distributed to the backend `Site`
//! and the frontend origin string, and convertible to the i18n
//! crate's typed site origin), health (applied to the router,
//! checked against pages), the static source, middleware, and the
//! page-cache store. Dangerous or inert combinations are
//! declaration errors naming the place, the cause, and the fix
//! (spec X-01): a GET/HEAD endpoint sharing a path shape with a
//! page, a health path a page pattern matches, a cache-declared
//! page with no page-cache backend (or a backend with no
//! cache-declared page), a site declaration that cannot reach a
//! prebuilt frontend, and singular declarations made twice.
//!
//! Page cache: [`StorePageCacheBackend`] adapts the stores crate's
//! `PageCacheStore` behind the frontend `PageCacheBackend` seam,
//! and `App` serves cache-declared pages through it. A response
//! carrying a per-request CSP nonce is never stored — the nonce
//! would be replayed to every later visitor — so with a nonce
//! source configured the cache is inert for those pages and every
//! request renders fresh; without one, documents cache normally.
//! See the adapter module for its contract and limits.

mod app;
mod builder;
mod builder_build;
mod middleware;
mod page_cache_adapter;
mod site;

pub use app::App;
pub use builder::AppBuilder;
pub use middleware::{Middleware, Next};
pub use page_cache_adapter::StorePageCacheBackend;
pub use site::SiteOrigin;

/// The i18n crate's site-origin type, re-exported so callers can
/// name the result of [`SiteOrigin::i18n_site_origin`] without
/// depending on the i18n crate directly.
pub use kamski_i18n::SiteOrigin as I18nSiteOrigin;

/// Re-exported so callers can name the declaration error type
/// without depending on the core crate directly.
pub use kamski_core::DeclarationError;
