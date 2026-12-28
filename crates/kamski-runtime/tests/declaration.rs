mod common;

use common::{body, param_endpoint, request, text_page};
use kamski_backend::{Health, Router};
use kamski_core::{Method, Request};
use kamski_frontend::Frontend;
use kamski_runtime::{App, Next, SiteOrigin};

#[test]
fn declaration_conflicts_are_errors() {
    // GET endpoint and page sharing a shape (param names differ).
    let error = App::builder()
        .endpoint(param_endpoint("GET", "/items/[id]", "id"))
        .frontend_builder(Frontend::builder().page(text_page("/items/[name]", "item")))
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("conflicts with page"), "{}", error.0);

    // A non-GET endpoint coexists with the page.
    App::builder()
        .endpoint(param_endpoint("POST", "/items/[id]", "id"))
        .frontend_builder(Frontend::builder().page(text_page("/items/[name]", "item")))
        .build()
        .unwrap();

    // The same check for an endpoint already on a prebuilt
    // router, with no pattern declared beside it: the check
    // reads the router's declarations back.
    let mut router = Router::new();
    router
        .register(param_endpoint("GET", "/items/[id]", "id"))
        .unwrap();
    let error = App::builder()
        .router(router)
        .frontend(
            Frontend::builder()
                .page(text_page("/items/[name]", "item"))
                .build()
                .unwrap(),
        )
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("conflicts with page"), "{}", error.0);

    // And through a frontend builder, which receives the
    // prebuilt router's endpoint patterns for its own check.
    let mut router = Router::new();
    router
        .register(param_endpoint("GET", "/items/[id]", "id"))
        .unwrap();
    let error = App::builder()
        .router(router)
        .frontend_builder(Frontend::builder().page(text_page("/items/[name]", "item")))
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("conflicts with page"), "{}", error.0);

    // Health path matched by a page pattern.
    let error = App::builder()
        .health(Health::new("/health/live", "/health/ready"))
        .frontend_builder(Frontend::builder().page(text_page("/[area]/live", "page")))
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("health path"), "{}", error.0);

    // Health path matched by an endpoint already on a prebuilt
    // router.
    let mut router = Router::new();
    router
        .register(param_endpoint("GET", "/health/[check]", "check"))
        .unwrap();
    let error = App::builder()
        .router(router)
        .health(Health::new("/health/live", "/health/ready"))
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("health path"), "{}", error.0);

    // Singular declarations made twice.
    let error = App::builder()
        .site_origin("https://example.com")
        .site_origin("https://example.org")
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("declared twice"), "{}", error.0);

    // Duplicate middleware names.
    let error = App::builder()
        .middleware_named("auth", |_: &Request, next: &mut Next| next.run())
        .middleware_named("auth", |_: &Request, next: &mut Next| next.run())
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("middleware name"), "{}", error.0);
}

#[test]
fn site_distribution_rules() {
    // A site declaration cannot reach a prebuilt frontend.
    let error = App::builder()
        .site(SiteOrigin::parse("https://example.com").unwrap())
        .frontend(
            Frontend::builder()
                .page(text_page("/", "home"))
                .build()
                .unwrap(),
        )
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("prebuilt"), "{}", error.0);

    // A router declaring a different site conflicts.
    let mut router = Router::new();
    router.site(kamski_backend::Site::parse("https://example.org").unwrap());
    let error = App::builder()
        .router(router)
        .site_origin("https://example.com")
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("declare it once"), "{}", error.0);

    // A malformed origin is a declaration error naming the fix.
    let error = App::builder()
        .site_origin("https://example.com/app")
        .build()
        .err()
        .unwrap();
    assert!(error.0.contains("origin only"), "{}", error.0);

    // The i18n share is a typed conversion of the one
    // declaration, in both spellings.
    let site = SiteOrigin::parse("https://Example.com:8443/").unwrap();
    let i18n = site.i18n_site_origin().unwrap();
    assert_eq!(i18n.as_str(), "https://example.com:8443");
    assert_eq!(
        i18n.absolute_url("/ja/articles").unwrap(),
        "https://example.com:8443/ja/articles"
    );
    let converted: kamski_runtime::I18nSiteOrigin = (&site).try_into().unwrap();
    assert_eq!(converted, i18n);
    // A host the i18n parser refuses (non-ASCII) is a declaration
    // error naming the punycode fix, not a different origin.
    let site = SiteOrigin::parse("https://例え.jp").unwrap();
    let error = site.i18n_site_origin().unwrap_err();
    assert!(error.0.contains("punycode"), "{}", error.0);

    // No site: absolute_url refuses instead of going relative.
    let app = App::builder().build().unwrap();
    assert!(app.absolute_url("/x").is_err());
    // And an app with nothing declared answers the JSON 404.
    let response = app.dispatch(&request(Method::Get, "/anything"));
    assert_eq!(response.status, 404);
    assert_eq!(body(&response), r#"{"error":"not_found"}"#);
}
