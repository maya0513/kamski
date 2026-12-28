use kamski_frontend::{
    CacheDisposition, MemoryPageCacheBackend, Method, PageCache, PageCacheRuntime, RenderedPage,
    Request, Response,
};
use std::cell::Cell;
use std::sync::Arc;

fn request(method: Method, path: &str, query: &str, headers: Vec<(&str, &str)>) -> Request {
    Request::new(
        method,
        path,
        query,
        headers
            .into_iter()
            .map(|(n, v)| (n.to_string(), v.to_string()))
            .collect(),
        vec![],
    )
}

fn runtime() -> PageCacheRuntime {
    PageCacheRuntime::new(Arc::new(MemoryPageCacheBackend::default()))
}

fn page_response(body: &str) -> Response {
    Response {
        status: 200,
        headers: vec![("content-type".to_string(), "text/html".to_string())],
        body: body.as_bytes().to_vec(),
    }
}

#[test]
fn miss_then_hit_with_age_and_disposition() {
    let runtime = runtime();
    let declaration = PageCache::new(60).tag("articles");
    let renders = Cell::new(0);
    let serve = |now: u64| {
        runtime
            .serve(
                &declaration,
                &vec![],
                &request(Method::Get, "/articles", "", vec![]),
                now,
                || {
                    renders.set(renders.get() + 1);
                    Ok(RenderedPage::new(page_response("v1")))
                },
            )
            .unwrap()
    };
    let first = serve(1_000);
    assert_eq!(first.disposition, CacheDisposition::Miss);
    assert_eq!(first.response.header("x-kamski-cache"), Some("miss"));
    let second = serve(3_500);
    assert_eq!(second.disposition, CacheDisposition::Hit);
    assert_eq!(second.response.body, b"v1");
    assert_eq!(second.response.header("age"), Some("2"));
    assert_eq!(renders.get(), 1);
    // HEAD shares the entry and drops the body.
    let head = runtime
        .serve(
            &declaration,
            &vec![],
            &request(Method::Head, "/articles", "", vec![]),
            4_000,
            || panic!("must not render"),
        )
        .unwrap();
    assert_eq!(head.disposition, CacheDisposition::Hit);
    assert!(head.response.body.is_empty());
}

#[test]
fn expiry_and_tag_bump_make_entries_stale() {
    let runtime = runtime();
    let declaration = PageCache::new(10).tag("articles");
    let renders = Cell::new(0);
    let serve = |now: u64| {
        runtime
            .serve(
                &declaration,
                &vec![],
                &request(Method::Get, "/a", "", vec![]),
                now,
                || {
                    renders.set(renders.get() + 1);
                    Ok(RenderedPage::new(page_response(&format!(
                        "v{}",
                        renders.get()
                    ))))
                },
            )
            .unwrap()
    };
    assert_eq!(serve(0).response.body, b"v1");
    assert_eq!(serve(9_999).disposition, CacheDisposition::Hit);
    assert_eq!(serve(10_000).response.body, b"v2", "expired at ttl");
    runtime.bump_tags(&["articles".to_string()]);
    let after_bump = serve(11_000);
    assert_eq!(after_bump.disposition, CacheDisposition::Miss);
    assert_eq!(after_bump.response.body, b"v3");
    assert_eq!(serve(12_000).disposition, CacheDisposition::Hit);
}

#[test]
fn bump_during_render_stores_an_already_stale_entry() {
    let backend = Arc::new(MemoryPageCacheBackend::default());
    let runtime = PageCacheRuntime::new(backend.clone());
    let declaration = PageCache::new(60).tag("articles");
    let bumper = runtime_bumper(&backend);
    let first = runtime
        .serve(
            &declaration,
            &vec![],
            &request(Method::Get, "/a", "", vec![]),
            0,
            || {
                bumper();
                Ok(RenderedPage::new(page_response("raced")))
            },
        )
        .unwrap();
    assert_eq!(first.disposition, CacheDisposition::Miss);
    let second = runtime
        .serve(
            &declaration,
            &vec![],
            &request(Method::Get, "/a", "", vec![]),
            1_000,
            || Ok(RenderedPage::new(page_response("fresh"))),
        )
        .unwrap();
    assert_eq!(second.disposition, CacheDisposition::Miss);
    assert_eq!(second.response.body, b"fresh");
}

fn runtime_bumper(backend: &Arc<MemoryPageCacheBackend>) -> impl Fn() {
    let backend = backend.clone();
    move || {
        use kamski_frontend::PageCacheBackend;
        backend.bump_tags(&["articles".to_string()]);
    }
}

#[test]
fn dynamic_tags_invalidate_and_are_validated() {
    let runtime = runtime();
    let declaration = PageCache::new(60);
    let serve = |now: u64| {
        runtime.serve(
            &declaration,
            &vec![],
            &request(Method::Get, "/a", "", vec![]),
            now,
            || {
                Ok(RenderedPage::with_tags(
                    page_response("tagged"),
                    vec!["author:7".to_string()],
                ))
            },
        )
    };
    assert_eq!(serve(0).unwrap().disposition, CacheDisposition::Miss);
    assert_eq!(serve(1).unwrap().disposition, CacheDisposition::Hit);
    runtime.bump_tags(&["author:7".to_string()]);
    assert_eq!(serve(2).unwrap().disposition, CacheDisposition::Miss);
    let invalid = runtime.serve(
        &declaration,
        &vec![],
        &request(Method::Get, "/b", "", vec![]),
        0,
        || {
            Ok(RenderedPage::with_tags(
                page_response("x"),
                vec!["  ".to_string()],
            ))
        },
    );
    assert!(invalid.is_err());
}

#[test]
fn vary_separates_keys_and_missing_differs_from_empty() {
    let runtime = runtime();
    let declaration = PageCache::new(60).vary("accept-language");
    let renders = Cell::new(0);
    let serve = |headers: Vec<(&str, &str)>| {
        runtime
            .serve(
                &declaration,
                &vec![],
                &request(Method::Get, "/a", "", headers),
                0,
                || {
                    renders.set(renders.get() + 1);
                    Ok(RenderedPage::new(page_response(&format!(
                        "v{}",
                        renders.get()
                    ))))
                },
            )
            .unwrap()
    };
    assert_eq!(serve(vec![("accept-language", "ja")]).response.body, b"v1");
    assert_eq!(serve(vec![("accept-language", "en")]).response.body, b"v2");
    assert_eq!(
        serve(vec![("accept-language", "ja")]).disposition,
        CacheDisposition::Hit
    );
    assert_eq!(serve(vec![]).response.body, b"v3");
    assert_eq!(serve(vec![("accept-language", "")]).response.body, b"v4");
}

#[test]
fn query_cookie_auth_and_no_cache_bypass() {
    let runtime = runtime();
    let declaration = PageCache::new(60);
    let renders = Cell::new(0);
    let serve = |req: Request| {
        runtime
            .serve(&declaration, &vec![], &req, 0, || {
                renders.set(renders.get() + 1);
                Ok(RenderedPage::new(page_response("x")))
            })
            .unwrap()
    };
    for req in [
        request(Method::Get, "/a", "page=2", vec![]),
        request(Method::Get, "/a", "", vec![("cookie", "kamski_session=x")]),
        request(Method::Get, "/a", "", vec![("authorization", "Bearer x")]),
        request(Method::Get, "/a", "", vec![("cache-control", "no-cache")]),
        request(Method::Post, "/a", "", vec![]),
    ] {
        assert_eq!(serve(req).disposition, CacheDisposition::Bypass);
    }
    // Nothing was stored: a plain GET still misses, then hits.
    assert_eq!(
        serve(request(Method::Get, "/a", "", vec![])).disposition,
        CacheDisposition::Miss
    );
    assert_eq!(
        serve(request(Method::Get, "/a", "", vec![])).disposition,
        CacheDisposition::Hit
    );
}

#[test]
fn uncacheable_responses_are_not_stored() {
    let runtime = runtime();
    let declaration = PageCache::new(60);
    for response in [
        Response {
            status: 500,
            headers: vec![],
            body: b"err".to_vec(),
        },
        Response {
            status: 200,
            headers: vec![("set-cookie".to_string(), "a=b".to_string())],
            body: b"x".to_vec(),
        },
        Response {
            status: 200,
            headers: vec![("cache-control".to_string(), "private".to_string())],
            body: b"x".to_vec(),
        },
    ] {
        let serve = |runtime: &PageCacheRuntime| {
            let response = response.clone();
            runtime
                .serve(
                    &declaration,
                    &vec![],
                    &request(Method::Get, "/a", "", vec![]),
                    0,
                    move || Ok(RenderedPage::new(response)),
                )
                .unwrap()
        };
        assert_eq!(serve(&runtime).disposition, CacheDisposition::Miss);
        assert_eq!(serve(&runtime).disposition, CacheDisposition::Miss);
    }
}

#[test]
fn tag_cap_resets_epoch() {
    let backend = Arc::new(MemoryPageCacheBackend::new(1024, 2));
    let runtime = PageCacheRuntime::new(backend);
    let declaration = PageCache::new(60).tag("one").tag("two");
    let serve = |runtime: &PageCacheRuntime| {
        runtime
            .serve(
                &declaration,
                &vec![],
                &request(Method::Get, "/a", "", vec![]),
                0,
                || Ok(RenderedPage::new(page_response("x"))),
            )
            .unwrap()
    };
    assert_eq!(serve(&runtime).disposition, CacheDisposition::Miss);
    assert_eq!(serve(&runtime).disposition, CacheDisposition::Hit);
    runtime.bump_tags(&["three".to_string()]); // exceeds tracked cap
    assert_eq!(serve(&runtime).disposition, CacheDisposition::Miss);
}
