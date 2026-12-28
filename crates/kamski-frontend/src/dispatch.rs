//! Dispatch: `Request -> Response` as a pure function (spec F-17,
//! F-18), including the swap/spa navigation protocol.
//!
//! Protocol (server side; client execution is out of scope):
//!
//! - Swap: the client sends `x-kamski-swap: 1` and its current layout
//!   scope as `x-kamski-layout: id1,id2`. When the target page
//!   declares swap navigation and the scope matches the page's layout
//!   ids exactly, the response is a fragment: a
//!   `<template data-kamski-swap-head>` carrying the merged head
//!   (title, meta, island styles), then the page content without
//!   layouts, then island asset scripts. Headers carry
//!   `x-kamski-swap: fragment`, `x-kamski-layout`, and
//!   `Vary: x-kamski-swap, x-kamski-layout`. Any mismatch (document
//!   page, different scope, error) falls back to the full document
//!   with `x-kamski-swap: full` so the client replaces the document.
//! - Spa: the client sends `x-kamski-spa: 1`. A client page with spa
//!   navigation answers JSON `{kind:"spa", props, title, layout,
//!   path}`; anything else falls back to the full document with
//!   `x-kamski-spa: full`. Load `notFound` answers 404 JSON, a load
//!   redirect answers the redirect itself.
//! - Every HTML response carries `x-kamski-layout` (comma-joined ids,
//!   empty when none) so the client knows the current scope.
//!
//! Non-GET/HEAD requests to pages are 404. HEAD renders like GET and
//! the body is dropped here, keeping `content-length`.

use crate::ctx::{Navigation, PageError, RenderMode};
use crate::document::valid_nonce;
use crate::frontend::Frontend;
use crate::page::Page;
use crate::render::{RenderKind, guarded};
use kamski_core::{Method, Params, Request, Response};

impl Frontend {
    pub fn dispatch(&self, request: &Request) -> Response {
        let response = self.dispatch_inner(request);
        if request.method == Method::Head {
            Response {
                body: Vec::new(),
                ..response
            }
        } else {
            response
        }
    }

    fn dispatch_inner(&self, request: &Request) -> Response {
        if !matches!(request.method, Method::Get | Method::Head) {
            return plain_response(404, "Not Found");
        }
        let swap_requested = request.header("x-kamski-swap") == Some("1");
        let spa_requested = request.header("x-kamski-spa") == Some("1");
        if !swap_requested
            && !spa_requested
            && let Some(resolver) = &self.static_files
            && let Some(response) = resolver.resolve(request.method, &request.path)
        {
            return response;
        }
        let Some((page, params)) = self.match_page(&request.path) else {
            return self.not_found_response(request, swap_requested, spa_requested);
        };
        if spa_requested {
            if page.render_mode == RenderMode::Client && page.navigation == Navigation::Spa {
                return self.spa_response(page, request, &params);
            }
            return self.document_response(
                page,
                request,
                &params,
                200,
                &[("x-kamski-spa", "full")],
            );
        }
        if swap_requested {
            let scope: Vec<&str> = request
                .header("x-kamski-layout")
                .map(|value| {
                    value
                        .split(',')
                        .map(str::trim)
                        .filter(|id| !id.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let scope_matches = scope.len() == page.layout_ids.len()
                && scope
                    .iter()
                    .zip(page.layout_ids.iter())
                    .all(|(a, b)| a == b);
            if page.navigation == Navigation::Swap && scope_matches {
                return self.fragment_response(page, request, &params);
            }
            return self.document_response(
                page,
                request,
                &params,
                200,
                &[("x-kamski-swap", "full")],
            );
        }
        self.document_response(page, request, &params, 200, &[])
    }

    fn nonce(&self) -> Result<Option<String>, PageError> {
        match (&self.config.csp, &self.config.nonce_source) {
            (Some(_), Some(source)) => {
                let nonce = source();
                if valid_nonce(&nonce) {
                    Ok(Some(nonce))
                } else {
                    Err(PageError::Error(
                        "nonce source returned a value that is not at \
                         least 16 base64url characters"
                            .to_string(),
                    ))
                }
            }
            _ => Ok(None),
        }
    }

    pub(crate) fn csp_header(&self, nonce: Option<&str>) -> Option<String> {
        self.config
            .csp
            .as_ref()
            .and_then(|csp| csp.header_value(nonce))
    }

    fn html_response(
        &self,
        status: u16,
        page: &Page,
        body: String,
        nonce: Option<&str>,
        extra: &[(&str, &str)],
    ) -> Response {
        let mut headers = vec![
            (
                "content-type".to_string(),
                "text/html; charset=utf-8".to_string(),
            ),
            ("content-length".to_string(), body.len().to_string()),
            ("x-kamski-layout".to_string(), page.layout_ids.join(",")),
        ];
        if let Some(policy) = self.csp_header(nonce) {
            headers.push(("content-security-policy".to_string(), policy));
        }
        let vary = match page.navigation {
            Navigation::Swap => Some("x-kamski-swap, x-kamski-layout"),
            Navigation::Spa => Some("x-kamski-spa"),
            Navigation::Document => None,
        };
        if let Some(vary) = vary {
            headers.push(("vary".to_string(), vary.to_string()));
        }
        for (name, value) in extra {
            headers.push((name.to_string(), value.to_string()));
        }
        Response {
            status,
            headers,
            body: body.into_bytes(),
        }
    }

    fn document_response(
        &self,
        page: &Page,
        request: &Request,
        params: &Params,
        status: u16,
        extra: &[(&str, &str)],
    ) -> Response {
        let nonce = match self.nonce() {
            Ok(nonce) => nonce,
            Err(_) => return plain_response(500, "Internal Server Error"),
        };
        match self.render_page(
            page,
            request,
            params,
            RenderKind::Document,
            nonce.as_deref(),
        ) {
            Ok(body) => self.html_response(status, page, body, nonce.as_deref(), extra),
            Err(error) => self.page_error_response(error, request, extra),
        }
    }

    fn fragment_response(&self, page: &Page, request: &Request, params: &Params) -> Response {
        let nonce = match self.nonce() {
            Ok(nonce) => nonce,
            Err(_) => return plain_response(500, "Internal Server Error"),
        };
        match self.render_page(
            page,
            request,
            params,
            RenderKind::Fragment,
            nonce.as_deref(),
        ) {
            Ok(body) => self.html_response(
                200,
                page,
                body,
                nonce.as_deref(),
                &[("x-kamski-swap", "fragment")],
            ),
            // A fragment that fails falls back to a full document so
            // the client never swaps in an error page body.
            Err(error) => self.page_error_response(error, request, &[("x-kamski-swap", "full")]),
        }
    }

    fn spa_response(&self, page: &Page, request: &Request, params: &Params) -> Response {
        let outcome = guarded("spa load", || {
            let props = self.load_props(page, request, params)?;
            let head = self.merged_head(page, &props)?;
            Ok((props, head))
        });
        match outcome {
            Ok((props, head)) => {
                let payload = serde_json::json!({
                    "kind": "spa",
                    "props": props,
                    "title": head.title_value(),
                    "layout": page.layout_ids,
                    "path": request.path,
                });
                let mut response = Response::json(200, &payload);
                response.set_header("vary", "x-kamski-spa");
                response.set_header("x-kamski-layout", page.layout_ids.join(","));
                response
            }
            Err(PageError::NotFound) => Response::error(404, "not_found"),
            Err(error) => self.page_error_response(error, request, &[("x-kamski-spa", "full")]),
        }
    }

    fn page_error_response(
        &self,
        error: PageError,
        request: &Request,
        extra: &[(&str, &str)],
    ) -> Response {
        match error {
            PageError::NotFound => self.not_found_response(request, false, false),
            PageError::Redirect { location, status } => {
                if [301, 302, 303, 307, 308].contains(&status)
                    && !location.is_empty()
                    && !location.chars().any(|c| c.is_control() || c == ' ')
                {
                    Response {
                        status,
                        headers: vec![
                            ("location".to_string(), location),
                            ("content-length".to_string(), "0".to_string()),
                        ],
                        body: Vec::new(),
                    }
                } else {
                    self.server_error_response(request, extra)
                }
            }
            PageError::Error(_) => self.server_error_response(request, extra),
        }
    }

    fn not_found_response(
        &self,
        request: &Request,
        swap_requested: bool,
        spa_requested: bool,
    ) -> Response {
        if spa_requested {
            return Response::error(404, "not_found");
        }
        let extra: &[(&str, &str)] = if swap_requested {
            &[("x-kamski-swap", "full")]
        } else {
            &[]
        };
        match &self.not_found_page {
            Some(page) => {
                let nonce = self.nonce().ok().flatten();
                match self.render_page(
                    page,
                    request,
                    &Vec::new(),
                    RenderKind::Document,
                    nonce.as_deref(),
                ) {
                    Ok(body) => self.html_response(404, page, body, nonce.as_deref(), extra),
                    Err(_) => plain_response(404, "Not Found"),
                }
            }
            None => plain_response(404, "Not Found"),
        }
    }

    fn server_error_response(&self, request: &Request, extra: &[(&str, &str)]) -> Response {
        match &self.error_page {
            Some(page) => {
                let nonce = self.nonce().ok().flatten();
                match self.render_page(
                    page,
                    request,
                    &Vec::new(),
                    RenderKind::Document,
                    nonce.as_deref(),
                ) {
                    Ok(body) => self.html_response(500, page, body, nonce.as_deref(), extra),
                    Err(_) => plain_response(500, "Internal Server Error"),
                }
            }
            None => plain_response(500, "Internal Server Error"),
        }
    }
}

fn plain_response(status: u16, text: &str) -> Response {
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
