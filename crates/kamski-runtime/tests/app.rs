mod common;

use std::sync::{Arc, Mutex};

use common::{body, ok_endpoint, request, request_with, text_page};
use kamski_backend::Health;
use kamski_core::{Method, Request, Response};
use kamski_frontend::{Frontend, Head, Html, Navigation, Page, StaticAsset};
use kamski_runtime::{App, Next};

fn static_source() -> Arc<dyn kamski_frontend::StaticFileSource> {
    Arc::new(|path: &str| match path {
        "/assets/app.css" => Some(StaticAsset::new(b"body {}".to_vec())),
        "/robots.txt" => Some(StaticAsset::new(b"User-agent: *".to_vec())),
        _ => None,
    })
}

/// The example-shaped whole: health, an endpoint, static files,
/// middleware, and pages in one App, each answering at its step.
#[test]
fn health_endpoint_static_middleware_and_page_in_one_app() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let seen_middleware = seen.clone();
    let app = App::builder()
        .site_origin("https://example.com")
        .health(Health::new("/health/live", "/health/ready").check("db", || true))
        .endpoint(ok_endpoint("GET", "/api/halls"))
        .endpoint(ok_endpoint("POST", "/api/reservations"))
        .static_source(static_source())
        .middleware(move |request: &Request, next: &mut Next| {
            seen_middleware.lock().unwrap().push(request.path.clone());
            let mut response = next.run();
            response.set_header("x-middleware", "seen");
            response
        })
        .frontend_builder(
            Frontend::builder()
                .page(
                    Page::builder("/")
                        .head(Head::new().title("Halls").canonical("/"))
                        .render(|_| Ok(Html::text("home page")))
                        .build()
                        .unwrap(),
                )
                .not_found_page(text_page("/404", "lost")),
        )
        .build()
        .unwrap();

    // Health answers first, without middleware.
    let live = app.dispatch(&request(Method::Get, "/health/live"));
    assert_eq!(live.status, 200);
    assert_eq!(body(&live), r#"{"status":"ok"}"#);
    assert_eq!(live.header("x-middleware"), None);
    let ready = app.dispatch(&request(Method::Get, "/health/ready"));
    assert_eq!(ready.status, 200);
    assert!(body(&ready).contains(r#""db":"ok""#));

    // Endpoints answer without middleware.
    let halls = app.dispatch(&request(Method::Get, "/api/halls"));
    assert_eq!(halls.status, 200);
    assert_eq!(body(&halls), r#"{"ok":true}"#);
    assert_eq!(halls.header("x-middleware"), None);

    // Static files answer through middleware.
    let css = app.dispatch(&request(Method::Get, "/assets/app.css"));
    assert_eq!(css.status, 200);
    assert_eq!(body(&css), "body {}");
    assert_eq!(css.header("content-type"), Some("text/css; charset=utf-8"));
    assert_eq!(css.header("x-middleware"), Some("seen"));

    // Pages answer through middleware; the site origin reached
    // the frontend canonical.
    let home = app.dispatch(&request(Method::Get, "/"));
    assert_eq!(home.status, 200);
    assert!(body(&home).contains("home page"));
    assert!(body(&home).contains("https://example.com/"));
    assert_eq!(home.header("x-middleware"), Some("seen"));

    // Unknown paths render the 404 page through middleware.
    let lost = app.dispatch(&request(Method::Get, "/nowhere"));
    assert_eq!(lost.status, 404);
    assert!(body(&lost).contains("lost"));
    assert_eq!(lost.header("x-middleware"), Some("seen"));

    // Middleware saw exactly the static/page requests.
    assert_eq!(
        seen.lock().unwrap().as_slice(),
        ["/assets/app.css", "/", "/nowhere"]
    );

    // The one site declaration is readable back in each share.
    let site = app.site_origin().unwrap();
    assert_eq!(site.origin(), "https://example.com");
    assert_eq!(site.backend_site().origin(), "https://example.com");
    assert_eq!(site.frontend_origin(), "https://example.com");
    assert_eq!(
        site.i18n_site_origin().unwrap().as_str(),
        "https://example.com"
    );
    assert_eq!(
        app.absolute_url("/reset-password").unwrap(),
        "https://example.com/reset-password"
    );
    assert_eq!(
        app.router().site_origin().unwrap().origin(),
        "https://example.com"
    );
}

#[test]
fn fallthrough_rules_bound_path_method_mismatch_and_preflight() {
    let app = App::builder()
        .endpoint(ok_endpoint("GET", "/api/halls"))
        .frontend_builder(Frontend::builder().page(text_page("/api/[name]", "page")))
        .build()
        .unwrap();

    // A bound path with an unbound method is the backend JSON
    // 404; it does not fall through to the page that also matches.
    let wrong_method = app.dispatch(&request(Method::Delete, "/api/halls"));
    assert_eq!(wrong_method.status, 404);
    assert_eq!(body(&wrong_method), r#"{"error":"not_found"}"#);
    assert_eq!(
        wrong_method.header("content-type"),
        Some("application/json")
    );

    // An unbound path falls through to the page.
    let page = app.dispatch(&request(Method::Get, "/api/other"));
    assert_eq!(page.status, 200);
    assert!(body(&page).contains("page"));

    // Preflight is answered by the backend even for a path no
    // endpoint binds, and never reaches the page.
    let preflight = app.dispatch(&request_with(
        Method::Options,
        "/api/other",
        vec![
            ("origin", "https://elsewhere.example"),
            ("access-control-request-method", "GET"),
        ],
    ));
    assert_eq!(preflight.status, 403);
    assert_eq!(body(&preflight), r#"{"error":"cors_forbidden"}"#);
}

#[test]
fn static_suppression_and_non_get_page() {
    let swap_page = Page::builder("/swap")
        .navigation(Navigation::Swap)
        .render(|_| Ok(Html::text("swap page")))
        .build()
        .unwrap();
    let app = App::builder()
        .static_source(Arc::new(|path: &str| match path {
            "/swap" => Some(StaticAsset::typed(b"file".to_vec(), "text/plain")),
            "/only-file.txt" => Some(StaticAsset::new(b"file".to_vec())),
            _ => None,
        }))
        .frontend_builder(Frontend::builder().page(swap_page))
        .build()
        .unwrap();

    // A plain GET gets the file; a swap request gets the page.
    let plain = app.dispatch(&request(Method::Get, "/swap"));
    assert_eq!(body(&plain), "file");
    let swap = app.dispatch(&request_with(
        Method::Get,
        "/swap",
        vec![("x-kamski-swap", "1"), ("x-kamski-layout", "")],
    ));
    assert!(body(&swap).contains("swap page"));
    let spa = app.dispatch(&request_with(
        Method::Get,
        "/swap",
        vec![("x-kamski-spa", "1")],
    ));
    assert!(body(&spa).contains("swap page"));

    // POST never receives a static file, and a non-GET/HEAD page
    // request is the frontend plain 404.
    let post_file = app.dispatch(&request(Method::Post, "/only-file.txt"));
    assert_eq!(post_file.status, 404);
    assert!(!body(&post_file).contains("file"));
    let post_page = app.dispatch(&request(Method::Post, "/swap"));
    assert_eq!(post_page.status, 404);
    assert_eq!(body(&post_page), "Not Found");

    // HEAD on a static file drops the body, keeps the length.
    let head = app.dispatch(&request(Method::Head, "/only-file.txt"));
    assert_eq!(head.status, 200);
    assert!(head.body.is_empty());
    assert_eq!(head.header("content-length"), Some("4"));
}

#[test]
fn middleware_order_short_circuit_and_double_next() {
    let order = Arc::new(Mutex::new(Vec::new()));
    let renders = Arc::new(Mutex::new(0));
    let renders_page = renders.clone();
    let page = Page::builder("/")
        .render(move |_| {
            *renders_page.lock().unwrap() += 1;
            Ok(Html::text("counted"))
        })
        .build()
        .unwrap();

    let order_outer = order.clone();
    let order_inner = order.clone();
    let app = App::builder()
        .middleware(move |_: &Request, next: &mut Next| {
            order_outer.lock().unwrap().push("outer-in");
            let mut response = next.run();
            order_outer.lock().unwrap().push("outer-out");
            response.set_header("x-outer", "1");
            response
        })
        .middleware(move |_: &Request, next: &mut Next| {
            order_inner.lock().unwrap().push("inner-in");
            // Double next: same response, one render, mutations
            // visible to the second call.
            next.response().set_header("x-inner", "1");
            let response = next.run();
            assert_eq!(response.header("x-inner"), Some("1"));
            order_inner.lock().unwrap().push("inner-out");
            response
        })
        .frontend_builder(Frontend::builder().page(page))
        .build()
        .unwrap();

    let response = app.dispatch(&request(Method::Get, "/"));
    assert_eq!(response.status, 200);
    assert_eq!(response.header("x-outer"), Some("1"));
    assert_eq!(response.header("x-inner"), Some("1"));
    assert_eq!(*renders.lock().unwrap(), 1);
    assert_eq!(
        order.lock().unwrap().as_slice(),
        ["outer-in", "inner-in", "inner-out", "outer-out"]
    );

    // Short-circuit: the page never renders.
    let app = App::builder()
        .middleware(|_: &Request, _: &mut Next| Response::error(401, "unauthorized"))
        .frontend_builder(Frontend::builder().page(text_page("/", "home")))
        .build()
        .unwrap();
    let response = app.dispatch(&request(Method::Get, "/"));
    assert_eq!(response.status, 401);
    assert_eq!(body(&response), r#"{"error":"unauthorized"}"#);

    // A panicking middleware is a plain 500.
    let app = App::builder()
        .middleware(|_: &Request, _: &mut Next| panic!("boom"))
        .frontend_builder(Frontend::builder().page(text_page("/", "home")))
        .build()
        .unwrap();
    let response = app.dispatch(&request(Method::Get, "/"));
    assert_eq!(response.status, 500);
    assert_eq!(body(&response), "Internal Server Error");
}
