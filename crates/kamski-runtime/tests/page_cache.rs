use std::sync::{Arc, Mutex};

use kamski_core::{Method, Request, Response};
use kamski_frontend::{
    CacheDisposition, Frontend, Html, Page, PageCache, PageCacheBackend, PageCacheRuntime,
    RenderedPage,
};
use kamski_runtime::{App, StorePageCacheBackend};
use kamski_stores::{Clock, FixedClock, MemoryPageCacheStore, Scope};

fn request(method: Method, path: &str, headers: Vec<(&str, &str)>) -> Request {
    Request::new(
        method,
        path,
        "",
        headers
            .into_iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect(),
        vec![],
    )
}

fn body(response: &Response) -> String {
    String::from_utf8(response.body.clone()).unwrap()
}

fn page_response(text: &str) -> Response {
    Response {
        status: 200,
        headers: vec![("content-type".to_string(), "text/html".to_string())],
        body: text.as_bytes().to_vec(),
    }
}

fn adapter(clock: Arc<FixedClock>) -> Arc<StorePageCacheBackend> {
    let store = MemoryPageCacheStore::with_clock(1024 * 1024, 4096, clock).unwrap();
    Arc::new(StorePageCacheBackend::new(Arc::new(store)))
}

/// The adapter behind the frontend runtime: miss, hit with Age,
/// tag bump invalidation, expiry — over the stores memory store.
#[test]
fn adapter_serves_hits_and_bump_invalidates() {
    let clock = Arc::new(FixedClock::new(1_000));
    let backend = adapter(clock.clone());
    assert_eq!(backend.scope(), Scope::Process);
    let runtime = PageCacheRuntime::new(backend.clone());
    let declaration = PageCache::new(60).tag("articles");
    let renders = Mutex::new(0);
    let serve = |now: u64, text: &'static str| {
        runtime
            .serve(
                &declaration,
                &vec![],
                &request(Method::Get, "/articles", vec![]),
                now,
                || {
                    *renders.lock().unwrap() += 1;
                    Ok(RenderedPage::new(page_response(text)))
                },
            )
            .unwrap()
    };

    clock.set(1_000);
    let first = serve(1_000, "v1");
    assert_eq!(first.disposition, CacheDisposition::Miss);
    clock.set(3_500);
    let second = serve(3_500, "v2");
    assert_eq!(second.disposition, CacheDisposition::Hit);
    assert_eq!(body(&second.response), "v1");
    assert_eq!(second.response.header("age"), Some("2"));
    assert_eq!(*renders.lock().unwrap(), 1);

    // A bump through the adapter invalidates.
    runtime.bump_tags(&["articles".to_string()]);
    clock.set(4_000);
    let third = serve(4_000, "v2");
    assert_eq!(third.disposition, CacheDisposition::Miss);
    assert_eq!(body(&third.response), "v2");

    // Expiry at the TTL boundary is a miss, not a stale hit.
    clock.set(64_000);
    let fourth = serve(64_000, "v3");
    assert_eq!(fourth.disposition, CacheDisposition::Miss);
    assert_eq!(backend.last_error(), None);
}

/// A tag bumped while the page renders keeps the entry out of
/// the cache (the pre-render snapshot no longer matches).
#[test]
fn adapter_refuses_entry_bumped_mid_render() {
    let clock = Arc::new(FixedClock::new(1_000));
    let backend = adapter(clock);
    let runtime = PageCacheRuntime::new(backend.clone());
    let declaration = PageCache::new(60).tag("articles");
    let bumped = runtime
        .serve(
            &declaration,
            &vec![],
            &request(Method::Get, "/articles", vec![]),
            1_000,
            || {
                backend.bump_tags(&["articles".to_string()]);
                Ok(RenderedPage::new(page_response("stale")))
            },
        )
        .unwrap();
    assert_eq!(body(&bumped.response), "stale");
    let next = runtime
        .serve(
            &declaration,
            &vec![],
            &request(Method::Get, "/articles", vec![]),
            2_000,
            || Ok(RenderedPage::new(page_response("fresh"))),
        )
        .unwrap();
    assert_eq!(next.disposition, CacheDisposition::Miss);
    assert_eq!(body(&next.response), "fresh");
}

fn cached_app(clock: Arc<FixedClock>, renders: Arc<Mutex<u32>>) -> App {
    let renders_page = renders.clone();
    let page = Page::builder("/articles")
        .cache(PageCache::new(60).tag("articles"))
        .render(move |_| {
            let mut count = renders_page.lock().unwrap();
            *count += 1;
            Ok(Html::text(&format!("render {count}")))
        })
        .build()
        .unwrap();
    let store = MemoryPageCacheStore::with_clock(1024 * 1024, 4096, clock.clone()).unwrap();
    App::builder()
        .page_cache_store(Arc::new(store))
        .page_cache_clock(move || clock.now_ms())
        .frontend_builder(Frontend::builder().page(page))
        .build()
        .unwrap()
}

/// Page-cache dispatch inside the App: miss then hit, bump
/// invalidation, credential bypass, HEAD sharing the GET entry.
#[test]
fn app_serves_cache_declared_pages_through_the_store() {
    let clock = Arc::new(FixedClock::new(1_000));
    let renders = Arc::new(Mutex::new(0));
    let app = cached_app(clock.clone(), renders.clone());

    let first = app.dispatch(&request(Method::Get, "/articles", vec![]));
    assert_eq!(first.header("x-kamski-cache"), Some("miss"));
    assert!(body(&first).contains("render 1"));

    clock.set(3_000);
    let second = app.dispatch(&request(Method::Get, "/articles", vec![]));
    assert_eq!(second.header("x-kamski-cache"), Some("hit"));
    assert_eq!(second.header("age"), Some("2"));
    assert!(body(&second).contains("render 1"));
    assert_eq!(*renders.lock().unwrap(), 1);

    // HEAD shares the entry and drops the body.
    let head = app.dispatch(&request(Method::Head, "/articles", vec![]));
    assert_eq!(head.header("x-kamski-cache"), Some("hit"));
    assert!(head.body.is_empty());

    // A cookie request bypasses and does not disturb the entry.
    let bypass = app.dispatch(&request(
        Method::Get,
        "/articles",
        vec![("cookie", "kamski_session=abc")],
    ));
    assert_eq!(bypass.header("x-kamski-cache"), Some("bypass"));
    assert!(body(&bypass).contains("render 2"));
    let still_hit = app.dispatch(&request(Method::Get, "/articles", vec![]));
    assert_eq!(still_hit.header("x-kamski-cache"), Some("hit"));
    assert!(body(&still_hit).contains("render 1"));

    // Bumping the declared tag invalidates.
    app.bump_cache_tags(&["articles"]).unwrap();
    clock.set(4_000);
    let after_bump = app.dispatch(&request(Method::Get, "/articles", vec![]));
    assert_eq!(after_bump.header("x-kamski-cache"), Some("miss"));
    assert!(body(&after_bump).contains("render 3"));
    assert_eq!(app.page_cache_last_error(), None);
}

/// With a nonce source configured, documents carry a per-request
/// nonce and are never stored: every request renders fresh and
/// the nonce differs. The cache is inert, not unsafe.
#[test]
fn nonce_bearing_documents_are_never_cached() {
    let clock = Arc::new(FixedClock::new(1_000));
    let renders = Arc::new(Mutex::new(0));
    let renders_page = renders.clone();
    let page = Page::builder("/articles")
        .cache(PageCache::new(60).tag("articles"))
        .render(move |_| {
            *renders_page.lock().unwrap() += 1;
            Ok(Html::text("article"))
        })
        .build()
        .unwrap();
    let nonces = Arc::new(Mutex::new(0));
    let nonces_source = nonces.clone();
    let store = MemoryPageCacheStore::with_clock(1024 * 1024, 4096, clock.clone()).unwrap();
    let app = App::builder()
        .page_cache_store(Arc::new(store))
        .page_cache_clock(move || clock.now_ms())
        .frontend_builder(
            Frontend::builder()
                .navigation_script("/assets/nav.js")
                .nonce_source(move || {
                    let mut count = nonces_source.lock().unwrap();
                    *count += 1;
                    format!("nonce-value-{count:04}")
                })
                .page(page),
        )
        .build()
        .unwrap();

    let first = app.dispatch(&request(Method::Get, "/articles", vec![]));
    assert_eq!(first.header("x-kamski-cache"), Some("miss"));
    assert!(body(&first).contains("nonce=\"nonce-value-0001\""));
    // The no-store marker the guard used does not leak out.
    assert_eq!(first.header("cache-control"), None);

    let second = app.dispatch(&request(Method::Get, "/articles", vec![]));
    assert_eq!(second.header("x-kamski-cache"), Some("miss"));
    assert!(body(&second).contains("nonce=\"nonce-value-0002\""));
    assert_eq!(*renders.lock().unwrap(), 2);
}

#[test]
fn cache_declaration_and_backend_must_come_together() {
    let cached_page = || {
        Page::builder("/articles")
            .cache(PageCache::new(60).tag("articles"))
            .render(|_| Ok(Html::text("article")))
            .build()
            .unwrap()
    };
    // Cache-declared page, no backend: inert declaration error.
    let error = App::builder()
        .frontend_builder(Frontend::builder().page(cached_page()))
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("inert"), "{}", error.0);

    // Backend, no cache-declared page: likewise.
    let store = MemoryPageCacheStore::new(1024 * 1024, 4096).unwrap();
    let error = App::builder()
        .page_cache_store(Arc::new(store))
        .frontend_builder(
            Frontend::builder().page(
                Page::builder("/")
                    .render(|_| Ok(Html::text("home")))
                    .build()
                    .unwrap(),
            ),
        )
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("inert"), "{}", error.0);

    // Expected scope mismatch is rejected at build (spec S-01).
    let store = MemoryPageCacheStore::new(1024 * 1024, 4096).unwrap();
    let error = App::builder()
        .page_cache_store(Arc::new(store))
        .page_cache_expected_scope(Scope::Shared)
        .frontend_builder(Frontend::builder().page(cached_page()))
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("scope"), "{}", error.0);

    // Bumping on an app with no backend is an error, not a no-op.
    let app = App::builder().build().unwrap();
    assert!(app.bump_cache_tags(&["articles"]).is_err());
}
