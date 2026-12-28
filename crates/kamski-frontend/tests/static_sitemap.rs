use kamski_frontend::{
    ChangeFreq, Frontend, Head, Html, Navigation, Page, ParamValue, RenderMode, Sitemap,
};
use serde_json::json;

#[test]
fn static_generation_enumerates_and_renders() {
    let posts = Page::builder("/posts/[id]")
        .render_mode(RenderMode::Static)
        .navigation(Navigation::Swap)
        .static_paths(|| {
            Ok(vec![
                vec![("id".to_string(), ParamValue::Single("1".to_string()))],
                vec![(
                    "id".to_string(),
                    ParamValue::Single("hello world".to_string()),
                )],
            ])
        })
        .load(|ctx| Ok(json!({"id": ctx.param("id").unwrap()})))
        .render(|ctx| {
            Ok(Html::text(&format!(
                "post {}",
                ctx.props()["id"].as_str().unwrap()
            )))
        })
        .build()
        .unwrap();
    let about = Page::builder("/about")
        .render_mode(RenderMode::Static)
        .head(Head::new().title("About"))
        .render(|_| Ok(Html::text("about")))
        .build()
        .unwrap();
    let server = Page::builder("/live")
        .render(|_| Ok(Html::text("live")))
        .build()
        .unwrap();
    let frontend = Frontend::builder()
        .page(posts)
        .page(about)
        .page(server)
        .build()
        .unwrap();

    let pages = frontend.generate_static().unwrap();
    let paths: Vec<&str> = pages.iter().map(|p| p.path.as_str()).collect();
    // Param values are percent-encoded into concrete paths; the
    // server page is not generated.
    assert_eq!(paths, vec!["/posts/1", "/posts/hello%20world", "/about"]);
    assert!(pages[0].html.contains("post 1"));
    assert!(pages[2].html.contains("<title>About</title>"));
    // Static output carries the CSP policy without a nonce.
    let policy = pages[0]
        .headers
        .iter()
        .find(|(name, _)| name == "content-security-policy")
        .map(|(_, value)| value.as_str())
        .unwrap();
    assert!(policy.contains("script-src 'self'"));
    assert!(!policy.contains("nonce"));
}

#[test]
fn static_generation_rejects_bad_enumeration() {
    let duplicate = Page::builder("/a/[id]")
        .render_mode(RenderMode::Static)
        .static_paths(|| {
            Ok(vec![
                vec![("id".to_string(), ParamValue::Single("1".to_string()))],
                vec![("id".to_string(), ParamValue::Single("1".to_string()))],
            ])
        })
        .render(|_| Ok(Html::empty()))
        .build()
        .unwrap();
    let frontend = Frontend::builder().page(duplicate).build().unwrap();
    assert!(frontend.generate_static().is_err());

    // A '/' inside a single param value is refused (spec F-03).
    let slash = Page::builder("/a/[id]")
        .render_mode(RenderMode::Static)
        .static_paths(|| {
            Ok(vec![vec![(
                "id".to_string(),
                ParamValue::Single("x/y".to_string()),
            )]])
        })
        .render(|_| Ok(Html::empty()))
        .build()
        .unwrap();
    let frontend = Frontend::builder().page(slash).build().unwrap();
    assert!(frontend.generate_static().is_err());

    // Missing param in an entry.
    let missing = Page::builder("/a/[id]")
        .render_mode(RenderMode::Static)
        .static_paths(|| Ok(vec![vec![]]))
        .render(|_| Ok(Html::empty()))
        .build()
        .unwrap();
    let frontend = Frontend::builder().page(missing).build().unwrap();
    assert!(frontend.generate_static().is_err());
}

#[test]
fn static_rest_paths() {
    let browse = Page::builder("/browse/[...path]")
        .render_mode(RenderMode::Static)
        .static_paths(|| {
            Ok(vec![
                vec![("path".to_string(), ParamValue::Rest(vec![]))],
                vec![(
                    "path".to_string(),
                    ParamValue::Rest(vec!["a".to_string(), "b c".to_string()]),
                )],
            ])
        })
        .render(|ctx| Ok(Html::text(&ctx.rest("path").unwrap().join("/"))))
        .build()
        .unwrap();
    let frontend = Frontend::builder().page(browse).build().unwrap();
    let pages = frontend.generate_static().unwrap();
    assert_eq!(pages[0].path, "/browse");
    assert_eq!(pages[1].path, "/browse/a/b%20c");
    assert!(pages[1].html.contains("a/b c"));
}

#[test]
fn sitemap_entry_collection() {
    let home = Page::builder("/")
        .sitemap(
            Sitemap::new()
                .priority(1.0)
                .changefreq(ChangeFreq::Daily)
                .lastmod("2026-12-01"),
        )
        .render(|_| Ok(Html::empty()))
        .build()
        .unwrap();
    let posts = Page::builder("/posts/[id]")
        .render_mode(RenderMode::Static)
        .static_paths(|| {
            Ok(vec![
                vec![("id".to_string(), ParamValue::Single("2".to_string()))],
                vec![("id".to_string(), ParamValue::Single("1".to_string()))],
            ])
        })
        .sitemap(Sitemap::new().priority(0.8))
        .render(|_| Ok(Html::empty()))
        .build()
        .unwrap();
    let dynamic = Page::builder("/tags/[tag]")
        .sitemap(Sitemap::new().path("/tags/rust").path("/tags/web"))
        .render(|_| Ok(Html::empty()))
        .build()
        .unwrap();
    let hidden = Page::builder("/hidden")
        .render(|_| Ok(Html::empty()))
        .build()
        .unwrap();
    let frontend = Frontend::builder()
        .site_origin("https://example.com")
        .page(home)
        .page(posts)
        .page(dynamic)
        .page(hidden)
        .build()
        .unwrap();

    let entries = frontend.sitemap_entries().unwrap();
    let locs: Vec<&str> = entries.iter().map(|e| e.loc.as_str()).collect();
    assert_eq!(
        locs,
        vec![
            "https://example.com/",
            "https://example.com/posts/1",
            "https://example.com/posts/2",
            "https://example.com/tags/rust",
            "https://example.com/tags/web",
        ]
    );
    assert_eq!(entries[0].priority, Some(1.0));
    assert_eq!(entries[0].changefreq, Some("daily"));
    assert_eq!(entries[0].lastmod.as_deref(), Some("2026-12-01"));
    assert_eq!(entries[1].priority, Some(0.8));
}

#[test]
fn sitemap_requires_site_origin() {
    let frontend = Frontend::builder()
        .page(
            Page::builder("/")
                .sitemap(Sitemap::new())
                .render(|_| Ok(Html::empty()))
                .build()
                .unwrap(),
        )
        .build()
        .unwrap();
    assert!(frontend.sitemap_entries().is_err());
}

#[test]
fn static_error_page_generates_but_stays_out_of_sitemap() {
    let frontend = Frontend::builder()
        .site_origin("https://example.com")
        .not_found_page(
            Page::builder("/404")
                .render_mode(RenderMode::Static)
                .sitemap(Sitemap::new())
                .render(|_| Ok(Html::text("not found")))
                .build()
                .unwrap(),
        )
        .build()
        .unwrap();
    let pages = frontend.generate_static().unwrap();
    assert_eq!(pages.len(), 1);
    assert_eq!(pages[0].path, "/404");
    assert!(frontend.sitemap_entries().unwrap().is_empty());
}
