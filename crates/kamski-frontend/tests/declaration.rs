use kamski_frontend::{
    Frontend, Html, Island, Method, Navigation, Page, PageCache, RenderMode, Sitemap, Trigger,
};

fn render_ok(ctx: &kamski_frontend::RenderCtx) -> Result<Html, kamski_frontend::PageError> {
    let _ = ctx;
    Ok(Html::text("ok"))
}

fn page(path: &str) -> kamski_frontend::PageBuilder {
    Page::builder(path).render(render_ok)
}

#[test]
fn combination_table() {
    // static + spa, client + swap are declaration errors.
    assert!(
        page("/a")
            .render_mode(RenderMode::Static)
            .navigation(Navigation::Spa)
            .build()
            .is_err()
    );
    assert!(
        page("/a")
            .render_mode(RenderMode::Client)
            .navigation(Navigation::Swap)
            .client_script("/app.js")
            .build()
            .is_err()
    );
    // static + cache, server + static_paths, client without script.
    assert!(
        page("/a")
            .render_mode(RenderMode::Static)
            .cache(PageCache::new(60))
            .build()
            .is_err()
    );
    assert!(page("/a").static_paths(|| Ok(vec![])).build().is_err());
    assert!(page("/a").render_mode(RenderMode::Client).build().is_err());
    assert!(page("/a").client_script("/app.js").build().is_err());
    // Parameterized static page without static_paths.
    assert!(
        page("/a/[id]")
            .render_mode(RenderMode::Static)
            .build()
            .is_err()
    );
    // No render function.
    assert!(Page::builder("/a").build().is_err());
    // The valid combinations build.
    assert!(
        page("/a")
            .render_mode(RenderMode::Static)
            .navigation(Navigation::Swap)
            .build()
            .is_ok()
    );
    assert!(
        page("/a")
            .render_mode(RenderMode::Client)
            .navigation(Navigation::Spa)
            .client_script("/app.js")
            .build()
            .is_ok()
    );
    assert!(
        page("/a")
            .cache(PageCache::new(60))
            .sitemap(Sitemap::new())
            .build()
            .is_ok()
    );
}

#[test]
fn page_cache_declaration_validation() {
    assert!(page("/a").cache(PageCache::new(0)).build().is_err());
    assert!(
        page("/a/[id]")
            .cache(PageCache::new(60).tag("item:{missing}"))
            .build()
            .is_err()
    );
    assert!(
        page("/a")
            .cache(PageCache::new(60).vary("cookie"))
            .build()
            .is_err()
    );
    assert!(
        page("/a")
            .cache(PageCache::new(60).vary("authorization"))
            .build()
            .is_err()
    );
    let cache = PageCache::new(60).tag("item:{id}").tag("all");
    let params = vec![(
        "id".to_string(),
        kamski_frontend::ParamValue::Single("42".to_string()),
    )];
    assert_eq!(
        cache.expand_tags(&params).unwrap(),
        vec!["item:42".to_string(), "all".to_string()]
    );
    // Rest params join with '/'.
    let cache = PageCache::new(60).tag("browse:{path}");
    let params = vec![(
        "path".to_string(),
        kamski_frontend::ParamValue::Rest(vec!["a".to_string(), "b".to_string()]),
    )];
    assert_eq!(cache.expand_tags(&params).unwrap(), vec!["browse:a/b"]);
}

#[test]
fn sitemap_declaration_validation() {
    assert!(
        page("/a")
            .sitemap(Sitemap::new().priority(1.5))
            .build()
            .is_err()
    );
    assert!(
        page("/a")
            .sitemap(Sitemap::new().lastmod("2026-13-01"))
            .build()
            .is_err()
    );
    // Paths on a paramless or static page are refused.
    assert!(
        page("/a")
            .sitemap(Sitemap::new().path("/a"))
            .build()
            .is_err()
    );
    assert!(
        page("/a/[id]")
            .render_mode(RenderMode::Static)
            .static_paths(|| Ok(vec![]))
            .sitemap(Sitemap::new().path("/a/1"))
            .build()
            .is_err()
    );
}

#[test]
fn registry_conflicts() {
    // Same shape, different param names: conflict.
    let result = Frontend::builder()
        .page(page("/a/[x]").build().unwrap())
        .page(page("/a/[y]").build().unwrap())
        .build();
    assert!(result.is_err());
    // Exact duplicate: conflict.
    let result = Frontend::builder()
        .page(page("/a").build().unwrap())
        .page(page("/a").build().unwrap())
        .build();
    assert!(result.is_err());
    // Static vs param coexist (specificity decides).
    assert!(
        Frontend::builder()
            .page(page("/a/[x]").build().unwrap())
            .page(page("/a/b").build().unwrap())
            .build()
            .is_ok()
    );
    // Unregistered layout reference.
    let result = Frontend::builder()
        .page(page("/a").layout("missing").build().unwrap())
        .build();
    assert!(result.is_err());
    // Duplicate island names.
    let result = Frontend::builder()
        .island(Island::new("counter").script("/c.js"))
        .island(Island::new("counter").script("/c2.js"))
        .build();
    assert!(result.is_err());
    // Island with a trigger but no script.
    let result = Frontend::builder()
        .island(Island::new("counter").trigger(Trigger::Load))
        .build();
    assert!(result.is_err());
    // Server-only island needs no script.
    assert!(
        Frontend::builder()
            .island(Island::new("badge").trigger(Trigger::None))
            .build()
            .is_ok()
    );
}

#[test]
fn endpoint_conflicts() {
    // GET endpoint sharing a page shape: declaration error.
    let result = Frontend::builder()
        .page(page("/a/[x]").build().unwrap())
        .endpoint("/a/[id]", &[Method::Get])
        .unwrap()
        .build();
    assert!(result.is_err());
    // POST endpoint coexists with the page.
    assert!(
        Frontend::builder()
            .page(page("/a").build().unwrap())
            .endpoint("/a", &[Method::Post])
            .unwrap()
            .build()
            .is_ok()
    );
}

#[test]
fn error_pages_must_render_on_server() {
    let client_404 = page("/404")
        .render_mode(RenderMode::Client)
        .client_script("/app.js")
        .build()
        .unwrap();
    assert!(
        Frontend::builder()
            .not_found_page(client_404)
            .build()
            .is_err()
    );
}

#[test]
fn site_origin_and_lang_validation() {
    assert!(
        Frontend::builder()
            .site_origin("https://example.com/blog")
            .build()
            .is_err()
    );
    assert!(
        Frontend::builder()
            .site_origin("example.com")
            .build()
            .is_err()
    );
    assert!(
        Frontend::builder()
            .site_origin("https://example.com/")
            .lang("ja")
            .build()
            .is_ok()
    );
    assert!(Frontend::builder().lang("not a tag!").build().is_err());
}
