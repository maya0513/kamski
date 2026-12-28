//! Middleware declarations (spec F-17): the layer between static
//! files and page rendering.
//!
//! Middleware wraps the static response when a static file
//! resolved and the page response otherwise; it never sees health
//! or endpoint responses, which answer before it. Middleware runs
//! outermost first in declaration order: the first declared is the
//! first to see the request and the last to see the response.
//!
//! A middleware may short-circuit by returning a response without
//! calling [`Next`], or call `next` and then mutate the response
//! it got — headers added, status replaced, body rewritten. The
//! downstream runs at most once per request however often `next`
//! is called: a second call returns the same response value, with
//! any mutations the middleware already made to it, rather than
//! re-rendering the page (spec F-17). To return that response,
//! clone it: `next.run()` is exactly `next.response().clone()`.
//!
//! A middleware that panics answers a plain 500 for that request;
//! outer middleware still sees (and may replace) that response.
//! Middleware is synchronous, like the rest of the core.

use kamski_core::{Request, Response};

/// One middleware layer. Closures of the shape
/// `Fn(&Request, &mut Next) -> Response` implement this directly;
/// a struct implements it when it carries state or a name worth
/// declaring.
pub trait Middleware: Send + Sync {
    fn handle(&self, request: &Request, next: &mut Next) -> Response;
}

impl<F> Middleware for F
where
    F: Fn(&Request, &mut Next) -> Response + Send + Sync,
{
    fn handle(&self, request: &Request, next: &mut Next) -> Response {
        self(request, next)
    }
}

/// The rest of the chain below one middleware layer: the remaining
/// middleware, then the static response if one resolved, else the
/// page response. The downstream result is computed on the first
/// call and cached, so repeated calls hand back the same response.
pub struct Next<'a> {
    inner: Box<dyn FnMut() -> Response + 'a>,
    cached: Option<Response>,
}

impl<'a> Next<'a> {
    pub(crate) fn new(inner: Box<dyn FnMut() -> Response + 'a>) -> Next<'a> {
        Next {
            inner,
            cached: None,
        }
    }

    /// The downstream response, mutably: mutations made here are
    /// what a later call to `response` (or `run`) sees.
    pub fn response(&mut self) -> &mut Response {
        if self.cached.is_none() {
            self.cached = Some((self.inner)());
        }
        self.cached.as_mut().expect("cached just above")
    }

    /// The downstream response as an owned value, for returning
    /// as-is or after mutation through [`Next::response`].
    pub fn run(&mut self) -> Response {
        self.response().clone()
    }

    /// Whether the downstream has run yet — false when this
    /// middleware short-circuited, or has not decided yet.
    pub fn called(&self) -> bool {
        self.cached.is_some()
    }
}
