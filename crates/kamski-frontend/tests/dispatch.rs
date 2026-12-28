use kamski_frontend::{
    Element, Frontend, Head, Html, Island, Layout, Method, Navigation, Page, PageError, RenderMode,
    Request, Response, Trigger,
};
use serde_json::json;

fn get(path: &str) -> Request {
    Request::new(Method::Get, path, "", vec![], vec![])
}

fn get_with(path: &str, headers: Vec<(&str, &str)>) -> Request {
    Request::new(
        Method::Get,
        path,
        "",
        headers
            .into_iter()
            .map(|(n, v)| (n.to_string(), v.to_string()))
            .collect(),
        vec![],
    )
}

fn body(response: &Response) -> String {
    String::from_utf8(response.body.clone()).unwrap()
}

fn text_page(path: &str, text: &'static str) -> Page {
    Page::builder(path)
        .render(move |_| Ok(Html::text(text)))
        .build()
        .unwrap()
}

#[test]
fn routing_specificity_static_param_rest() {
    let frontend = Frontend::builder()
        .page(text_page("/a/[...rest]", "rest"))
        .page(text_page("/a/[x]", "param"))
        .page(text_page("/a/b", "static"))
        .build()
        .unwrap();
    assert!(body(&frontend.dispatch(&get("/a/b"))).contains("static"));
    assert!(body(&frontend.dispatch(&get("/a/c"))).contains("param"));
    assert!(body(&frontend.dispatch(&get("/a/c/d"))).contains("rest"));
    assert!(body(&frontend.dispatch(&get("/a/b/"))).contains("static"));
    assert!(body(&frontend.dispatch(&get("/a"))).contains("rest"));
}

#[test]
fn document_assembly_and_head_merge() {
    let page = Page::builder("/posts/[id]")
        .layout("main")
        .head(
            Head::new()
                .title("Post <One>")
                .description("page description")
                .canonical("/posts/1")
                .alternate("ja", "/ja/posts/1")
                .alternate("en", "/posts/1"),
        )
        .load(|ctx| Ok(json!({"id": ctx.param("id").unwrap()})))
        .render(|ctx| {
            Ok(Element::new("h1")
                .text(&format!("post {}", ctx.props()["id"].as_str().unwrap()))
                .build()
                .unwrap())
        })
        .build()
        .unwrap();
    let frontend = Frontend::builder()
        .lang("ja")
        .site_origin("https://example.com")
        .default_head(
            Head::new()
                .title("Site")
                .description("site description")
                .meta_name("theme-color", "#fff"),
        )
        .layout(
            Layout::new("main", |_, content| {
                Ok(Element::new("main").child(content).build().unwrap())
            })
            .head(Head::new().meta_name("theme-color", "#000")),
        )
        .page(page)
        .build()
        .unwrap();
    let response = frontend.dispatch(&get("/posts/1"));
    assert_eq!(response.status, 200);
    let html = body(&response);
    assert!(html.starts_with("<!DOCTYPE html><html lang=\"ja\">"));
    assert!(html.contains("<meta charset=\"utf-8\">"));
    assert!(html.contains("<title>Post &lt;One&gt;</title>"));
    assert!(html.contains("<meta property=\"og:title\" content=\"Post &lt;One&gt;\">"));
    assert!(html.contains("content=\"page description\""));
    assert!(!html.contains("site description"));
    assert!(html.contains("content=\"#000\""));
    assert!(!html.contains("content=\"#fff\""));
    assert!(html.contains("<link rel=\"canonical\" href=\"https://example.com/posts/1\">"));
    assert!(html.contains(
        "<link rel=\"alternate\" hreflang=\"ja\" href=\"https://example.com/ja/posts/1\">"
    ));
    assert!(html.contains("<main><h1>post 1</h1></main>"));
    assert_eq!(response.header("x-kamski-layout"), Some("main"));
    assert_eq!(
        response.header("content-type"),
        Some("text/html; charset=utf-8")
    );
}

#[test]
fn island_marker_props_and_assets() {
    let page = Page::builder("/")
        .render(|ctx| {
            let counter = ctx.island(
                "counter",
                &json!({"count": 3, "label": "</script>"}),
                Html::text("count: 3"),
            )?;
            let badge = ctx.island("badge", &json!({}), Html::text("new"))?;
            Ok(Html::concat([counter, badge]))
        })
        .build()
        .unwrap();
    let frontend = Frontend::builder()
        .island(
            Island::new("counter")
                .trigger(Trigger::Visible)
                .script("/assets/counter.js")
                .style("/assets/counter.css")
                .props_schema(kamski_validation::object(vec![
                    ("count", kamski_validation::number()),
                    ("label", kamski_validation::string()),
                ])),
        )
        .island(Island::new("badge").trigger(Trigger::None))
        .page(page)
        .build()
        .unwrap();
    let html = body(&frontend.dispatch(&get("/")));
    assert!(html.contains(
        "<div data-kamski-island=\"counter\" data-kamski-trigger=\"visible\">count: 3</div>"
    ));
    assert!(html.contains("data-kamski-island-props=\"counter\""));
    assert!(!html.contains("</script>\"}"));
    assert!(html.contains("\\u003c/script\\u003e"));
    assert!(html.contains("<link rel=\"stylesheet\" href=\"/assets/counter.css\">"));
    assert!(html.contains("<script type=\"module\" src=\"/assets/counter.js\"></script>"));
    assert!(
        html.contains("<div data-kamski-island=\"badge\" data-kamski-trigger=\"none\">new</div>")
    );
    assert!(!html.contains("data-kamski-island-props=\"badge\""));
}

#[test]
fn island_props_schema_and_unknown_island_fail_render() {
    let bad_props = Page::builder("/bad")
        .render(|ctx| ctx.island("counter", &json!({"count": "three"}), Html::empty()))
        .build()
        .unwrap();
    let unknown = Page::builder("/unknown")
        .render(|ctx| ctx.island("nope", &json!({}), Html::empty()))
        .build()
        .unwrap();
    let frontend = Frontend::builder()
        .island(
            Island::new("counter")
                .script("/c.js")
                .props_schema(kamski_validation::object(vec![(
                    "count",
                    kamski_validation::number(),
                )])),
        )
        .page(bad_props)
        .page(unknown)
        .build()
        .unwrap();
    assert_eq!(frontend.dispatch(&get("/bad")).status, 500);
    assert_eq!(frontend.dispatch(&get("/unknown")).status, 500);
}

fn swap_frontend() -> Frontend {
    let layout = Layout::new("main", |_, content| {
        Ok(Element::new("main").child(content).build().unwrap())
    });
    let page = Page::builder("/swap")
        .navigation(Navigation::Swap)
        .layout("main")
        .head(Head::new().title("Swap Title"))
        .render(|_| Ok(Html::text("fragment body")))
        .build()
        .unwrap();
    Frontend::builder()
        .layout(layout)
        .page(page)
        .build()
        .unwrap()
}

#[test]
fn swap_fragment_and_fallbacks() {
    let frontend = swap_frontend();
    let response = frontend.dispatch(&get_with(
        "/swap",
        vec![("x-kamski-swap", "1"), ("x-kamski-layout", "main")],
    ));
    assert_eq!(response.status, 200);
    assert_eq!(response.header("x-kamski-swap"), Some("fragment"));
    assert_eq!(
        response.header("vary"),
        Some("x-kamski-swap, x-kamski-layout")
    );
    let html = body(&response);
    assert!(html.contains("<template data-kamski-swap-head=\"\">"));
    assert!(html.contains("<title>Swap Title</title>"));
    assert!(html.contains("fragment body"));
    assert!(!html.contains("<main>"));
    assert!(!html.contains("<!DOCTYPE html>"));

    let response = frontend.dispatch(&get_with(
        "/swap",
        vec![("x-kamski-swap", "1"), ("x-kamski-layout", "other")],
    ));
    assert_eq!(response.header("x-kamski-swap"), Some("full"));
    assert!(body(&response).contains("<main>fragment body</main>"));

    let response = frontend.dispatch(&get("/swap"));
    assert_eq!(response.header("x-kamski-swap"), None);
    assert_eq!(
        response.header("vary"),
        Some("x-kamski-swap, x-kamski-layout")
    );
}

#[test]
fn client_page_shell_and_spa_protocol() {
    let page = Page::builder("/app")
        .render_mode(RenderMode::Client)
        .navigation(Navigation::Spa)
        .client_script("/assets/app.js")
        .head(Head::new().title("App"))
        .load(|_| Ok(json!({"user": "ren"})))
        .render(|_| Ok(Html::text("shell")))
        .build()
        .unwrap();
    let frontend = Frontend::builder().page(page).build().unwrap();

    let html = body(&frontend.dispatch(&get("/app")));
    assert!(html.contains("shell"));
    assert!(html.contains(
        "<script type=\"application/json\" id=\"kamski-props\" data-kamski-page=\"/app\">{\"user\":\"ren\"}</script>"
    ));
    assert!(html.contains("<script type=\"module\" src=\"/assets/app.js\"></script>"));

    let response = frontend.dispatch(&get_with("/app", vec![("x-kamski-spa", "1")]));
    assert_eq!(response.status, 200);
    let payload: serde_json::Value = serde_json::from_slice(&response.body).unwrap();
    assert_eq!(payload["kind"], "spa");
    assert_eq!(payload["props"]["user"], "ren");
    assert_eq!(payload["title"], "App");
    assert_eq!(response.header("vary"), Some("x-kamski-spa"));
}

#[test]
fn load_outcomes_redirect_not_found_reserved() {
    let redirect = Page::builder("/old")
        .load(|_| Err(PageError::redirect("/new")))
        .render(|_| Ok(Html::empty()))
        .build()
        .unwrap();
    let missing = Page::builder("/missing")
        .load(|_| Err(PageError::NotFound))
        .render(|_| Ok(Html::empty()))
        .build()
        .unwrap();
    let reserved = Page::builder("/reserved")
        .load(|_| Ok(json!({"params": {}})))
        .render(|_| Ok(Html::empty()))
        .build()
        .unwrap();
    let non_object = Page::builder("/list")
        .load(|_| Ok(json!([1, 2])))
        .render(|_| Ok(Html::empty()))
        .build()
        .unwrap();
    let frontend = Frontend::builder()
        .page(redirect)
        .page(missing)
        .page(reserved)
        .page(non_object)
        .not_found_page(text_page("/404", "custom not found"))
        .build()
        .unwrap();

    let response = frontend.dispatch(&get("/old"));
    assert_eq!(response.status, 302);
    assert_eq!(response.header("location"), Some("/new"));

    let response = frontend.dispatch(&get("/missing"));
    assert_eq!(response.status, 404);
    assert!(body(&response).contains("custom not found"));

    let response = frontend.dispatch(&get("/nowhere"));
    assert_eq!(response.status, 404);
    assert!(body(&response).contains("custom not found"));

    assert_eq!(frontend.dispatch(&get("/reserved")).status, 500);
    assert_eq!(frontend.dispatch(&get("/list")).status, 500);
}

#[test]
fn error_page_and_plain_fallbacks() {
    let boom = Page::builder("/boom")
        .render(|_| Err(PageError::error("secret detail")))
        .build()
        .unwrap();
    let panic_page = Page::builder("/panic")
        .render(|_| panic!("kaboom"))
        .build()
        .unwrap();
    let frontend = Frontend::builder()
        .page(boom)
        .page(panic_page)
        .error_page(text_page("/500", "custom error"))
        .build()
        .unwrap();
    let response = frontend.dispatch(&get("/boom"));
    assert_eq!(response.status, 500);
    assert!(body(&response).contains("custom error"));
    assert!(!body(&response).contains("secret detail"));
    assert_eq!(frontend.dispatch(&get("/panic")).status, 500);

    let frontend = Frontend::builder()
        .page(text_page("/", "home"))
        .build()
        .unwrap();
    let response = frontend.dispatch(&get("/nowhere"));
    assert_eq!(response.status, 404);
    assert_eq!(body(&response), "Not Found");
}

#[test]
fn method_handling_head_and_post() {
    let frontend = Frontend::builder()
        .page(text_page("/", "home"))
        .build()
        .unwrap();
    let head = frontend.dispatch(&Request::new(Method::Head, "/", "", vec![], vec![]));
    assert_eq!(head.status, 200);
    assert!(head.body.is_empty());
    let get_response = frontend.dispatch(&get("/"));
    assert_eq!(
        head.header("content-length"),
        get_response.header("content-length")
    );
    let post = frontend.dispatch(&Request::new(Method::Post, "/", "", vec![], vec![]));
    assert_eq!(post.status, 404);
}

#[test]
fn csp_nonce_seam() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let counter = AtomicUsize::new(0);
    let frontend = Frontend::builder()
        .navigation_script("/assets/nav.js")
        .nonce_source(move || {
            let n = counter.fetch_add(1, Ordering::SeqCst);
            format!("nonce-value-{n:04}")
        })
        .page(text_page("/", "home"))
        .build()
        .unwrap();
    let first = frontend.dispatch(&get("/"));
    let policy = first.header("content-security-policy").unwrap();
    assert!(policy.contains("script-src 'self' 'nonce-nonce-value-0000'"));
    assert!(body(&first).contains("nonce=\"nonce-value-0000\""));
    let second = frontend.dispatch(&get("/"));
    assert!(
        second
            .header("content-security-policy")
            .unwrap()
            .contains("nonce-value-0001")
    );

    let frontend = Frontend::builder()
        .csp(None)
        .page(text_page("/", "home"))
        .build()
        .unwrap();
    assert_eq!(
        frontend
            .dispatch(&get("/"))
            .header("content-security-policy"),
        None
    );
}
