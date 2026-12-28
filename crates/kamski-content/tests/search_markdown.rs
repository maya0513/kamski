use kamski_content::{
    CollectionDecl, CollectionKind, Collections, EntryInput, HtmlPolicy, MarkdownRenderer,
    PulldownRenderer, Rendered, Runtime, Trust,
};
use kamski_validation::{array, boolean, object, optional, string};
use serde_json::json;
use std::sync::atomic::{AtomicUsize, Ordering};

fn articles() -> CollectionDecl {
    CollectionDecl::new(
        "articles",
        CollectionKind::Content,
        Runtime::Server,
        object(vec![
            ("title", string()),
            ("tags", optional(array(string()))),
            ("draft", optional(boolean())),
        ]),
    )
    .trust(Trust::Author)
    .draft_field("draft")
    .search_fields(vec!["title", "tags", "body"])
}

fn article(id: &str, frontmatter: serde_json::Value, body: &str) -> EntryInput {
    EntryInput::content("articles", id, frontmatter, body)
}

fn fixture() -> Collections {
    Collections::build(
        vec![articles()],
        vec![
            article("oak-title", json!({"title": "Oak guide"}), "About trees."),
            article(
                "oak-body",
                json!({"title": "Trees", "draft": true}),
                "The oak is tall.",
            ),
            article(
                "pine",
                json!({"title": "Pine", "tags": ["oak", "forest"]}),
                "Green.",
            ),
            article("ja", json!({"title": "樫の木"}), "樫の木は大きい。"),
        ],
    )
    .unwrap()
}

#[test]
fn search_ranking_and_draft_marker() {
    // 6.6: title match outranks body match; draft stays, marked.
    let collections = fixture();
    let hits = collections.search("articles", "oak", None).unwrap();
    let ids: Vec<&str> = hits.iter().map(|hit| hit.entry.id()).collect();
    assert_eq!(ids, ["oak-title", "pine", "oak-body"]);
    assert!(hits[2].entry.is_draft());
    assert!(!hits[0].entry.is_draft());
}

#[test]
fn search_empty_undeclared_and_japanese() {
    // 6.7
    let collections = fixture();
    assert!(
        collections
            .search("articles", "   ", None)
            .unwrap()
            .is_empty()
    );
    let hits = collections.search("articles", "樫の木", None).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].entry.id(), "ja");

    let plain = CollectionDecl::new(
        "plain",
        CollectionKind::Data,
        Runtime::Server,
        object(vec![("name", string())]),
    );
    let collections = Collections::build(vec![plain], vec![]).unwrap();
    let error = collections.search("plain", "x", None).unwrap_err();
    assert!(error.to_string().contains("search fields"), "{error}");
}

#[test]
fn search_terms_phrase_and_tie_break() {
    // 6.8
    let collections = Collections::build(
        vec![articles()],
        vec![
            article("both", json!({"title": "red oak"}), "x"),
            article("scattered", json!({"title": "oak", "tags": ["red"]}), "x"),
            article("one", json!({"title": "oak oak oak"}), "x"),
            article("aaa", json!({"title": "oak"}), "x"),
            article("bbb", json!({"title": "oak"}), "x"),
        ],
    )
    .unwrap();
    let hits = collections.search("articles", "red oak", None).unwrap();
    let ids: Vec<&str> = hits.iter().map(|hit| hit.entry.id()).collect();
    // All terms + phrase, then all terms scattered, then one term.
    assert_eq!(ids, ["both", "scattered", "one", "aaa", "bbb"]);
    assert!(hits[0].phrase);
    assert_eq!(hits[0].matched_terms, 2);
    // Repeated query terms count once.
    let hits = collections.search("articles", "oak oak", None).unwrap();
    assert!(hits.iter().all(|hit| hit.matched_terms == 1));
    // Equal score ties break by id: aaa/bbb/both/scattered all score one
    // title occurrence, so they follow "one" in id order.
    let ids: Vec<&str> = hits.iter().map(|hit| hit.entry.id()).collect();
    assert_eq!(ids, ["one", "aaa", "bbb", "both", "scattered"]);
}

#[test]
fn search_locale_pool() {
    let localized = articles().localized("en");
    let collections = Collections::build(
        vec![localized],
        vec![
            article("a", json!({"title": "Oak EN"}), "x").locale("en"),
            article("a", json!({"title": "樫 JA"}), "x").locale("ja"),
            article("b", json!({"title": "Oak neutral"}), "x"),
        ],
    )
    .unwrap();
    // Locale pool: ja version of a (no oak), locale-less b.
    let hits = collections.search("articles", "oak", Some("ja")).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].entry.id(), "b");
    // No locale: every version.
    let hits = collections.search("articles", "oak", None).unwrap();
    assert_eq!(hits.len(), 2);
}

struct CountingRenderer(AtomicUsize);

impl MarkdownRenderer for CountingRenderer {
    fn render(&self, body: &str) -> Rendered {
        self.0.fetch_add(1, Ordering::SeqCst);
        Rendered {
            html: format!("<p>{body}</p>"),
            headings: vec![],
            links: vec![],
        }
    }
}

#[test]
fn html_is_rendered_once_and_cached() {
    // 6.5
    let collections = fixture();
    let entry = collections
        .entry("articles", "pine", None)
        .unwrap()
        .unwrap();
    let renderer = CountingRenderer(AtomicUsize::new(0));
    let first = entry.rendered_with(&renderer).html.clone();
    let second = entry.rendered_with(&renderer).html.clone();
    assert_eq!(first, second);
    assert_eq!(renderer.0.load(Ordering::SeqCst), 1);
    // Uncached render does not disturb the cache.
    let _ = entry.render(&renderer);
    assert_eq!(renderer.0.load(Ordering::SeqCst), 2);
    let _ = entry.rendered_with(&renderer);
    assert_eq!(renderer.0.load(Ordering::SeqCst), 2);
}

#[test]
fn pulldown_gfm_headings_and_links() {
    let renderer = PulldownRenderer::default();
    let rendered = renderer.render(
        "# Hello World\n\n## Hello World\n\nSee [the guide](/guide) and ~~old~~ text.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n",
    );
    assert!(
        rendered.html.contains("<h1 id=\"hello-world\">"),
        "{}",
        rendered.html
    );
    assert!(
        rendered.html.contains("<h2 id=\"hello-world-1\">"),
        "{}",
        rendered.html
    );
    assert!(rendered.html.contains("<table>"), "{}", rendered.html);
    assert!(
        rendered.html.contains("<del>old</del>"),
        "{}",
        rendered.html
    );
    assert_eq!(rendered.headings.len(), 2);
    assert_eq!(rendered.headings[0].level, 1);
    assert_eq!(rendered.headings[0].text, "Hello World");
    assert_eq!(rendered.links.len(), 1);
    assert_eq!(rendered.links[0].href, "/guide");
    assert_eq!(rendered.links[0].text, "the guide");
}

#[test]
fn raw_html_stripped_by_default_allowed_on_request() {
    let body = "Before <b>bold</b> after.\n\n<script>alert(1)</script>\n\n[click](javascript:alert(1)) and ![x](data:text/html;base64,AAAA)\n";
    let stripped = PulldownRenderer::default().render(body);
    assert!(!stripped.html.contains("<b>"), "{}", stripped.html);
    assert!(stripped.html.contains("bold"), "{}", stripped.html);
    assert!(!stripped.html.contains("script"), "{}", stripped.html);
    assert!(!stripped.html.contains("javascript:"), "{}", stripped.html);
    assert!(!stripped.html.contains("data:text"), "{}", stripped.html);
    assert_eq!(stripped.links[0].href, "#");

    let allowed = PulldownRenderer::new(HtmlPolicy::AllowAuthorHtml).render(body);
    assert!(allowed.html.contains("<b>bold</b>"), "{}", allowed.html);
    assert!(allowed.html.contains("<script>"), "{}", allowed.html);
    // Dangerous destinations are neutralized under either policy.
    assert!(!allowed.html.contains("javascript:"), "{}", allowed.html);
}

#[test]
fn entry_html_uses_default_renderer() {
    let collections = fixture();
    let entry = collections
        .entry("articles", "pine", None)
        .unwrap()
        .unwrap();
    let rendered = entry.html().unwrap();
    assert!(rendered.html.contains("Green."), "{}", rendered.html);
    assert!(std::ptr::eq(rendered, entry.html().unwrap()));
}
