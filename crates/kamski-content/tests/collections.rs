use kamski_content::{
    CollectionDecl, CollectionKind, Collections, ContentError, EntryInput, Runtime, Trust,
};
use kamski_validation::{array, boolean, object, optional, string};
use serde_json::json;

fn guides() -> CollectionDecl {
    CollectionDecl::new(
        "guides",
        CollectionKind::Content,
        Runtime::Build,
        object(vec![
            ("title", string()),
            ("draft", optional(boolean())),
            ("author", optional(string())),
            ("tags", optional(array(string()))),
        ]),
    )
    .trust(Trust::Author)
    .draft_field("draft")
    .search_fields(vec!["title", "tags", "body"])
    .reference("author", "authors")
}

fn authors() -> CollectionDecl {
    CollectionDecl::new(
        "authors",
        CollectionKind::Data,
        Runtime::Server,
        object(vec![("name", string())]),
    )
}

fn build(inputs: Vec<EntryInput>) -> Result<Collections, ContentError> {
    Collections::build(vec![guides(), authors()], inputs)
}

fn guide(id: &str, frontmatter: serde_json::Value, body: &str) -> EntryInput {
    EntryInput::content("guides", id, frontmatter, body)
}

#[test]
fn declaration_errors_name_the_fix() {
    // 6.1: trust missing, bad dir.
    let no_trust = CollectionDecl::new(
        "guides",
        CollectionKind::Content,
        Runtime::Build,
        object(vec![("title", string())]),
    );
    let error = Collections::build(vec![no_trust], vec![]).unwrap_err();
    assert!(error.to_string().contains("trust"), "{error}");

    for dir in ["../x", "/abs", "", "content//x", "node_modules/x"] {
        let decl = guides().dir(dir);
        let error = Collections::build(vec![decl, authors()], vec![]).unwrap_err();
        assert!(error.to_string().contains("dir"), "{dir}: {error}");
    }

    // Trust on a data collection, unknown search/reference/draft fields,
    // empty and duplicate search fields, reference to undeclared target.
    let cases: Vec<CollectionDecl> = vec![
        authors().trust(Trust::Author),
        guides().search_fields(vec!["missing"]),
        guides().search_fields(vec![]),
        guides().search_fields(vec!["title", "title"]),
        guides().draft_field("title"),
        guides().reference("tags", "authors"),
        guides().reference("title", "ghosts"),
    ];
    for decl in cases {
        assert!(Collections::build(vec![decl, authors()], vec![]).is_err());
    }
    // "body" search on a data collection.
    let decl = authors().search_fields(vec!["body"]);
    assert!(Collections::build(vec![decl], vec![]).is_err());
}

#[test]
fn entry_validation_and_duplicates() {
    let collections = build(vec![
        EntryInput::data("authors", "ren", json!({"name": "Ren"})),
        guide(
            "hello",
            json!({"title": "Hello", "author": "ren"}),
            "# Hello",
        ),
    ])
    .unwrap();
    assert_eq!(collections.collection("guides").unwrap().len(), 1);

    // Schema failure keeps the validation issues.
    let error = build(vec![guide("bad", json!({"title": 3}), "x")]).unwrap_err();
    match error {
        ContentError::Validation { issues, .. } => assert!(!issues.is_empty()),
        other => panic!("expected validation error, got {other}"),
    }
    // Duplicate id, bad slug, unknown collection, kind mismatch.
    assert!(
        build(vec![
            guide("a", json!({"title": "A"}), "x"),
            guide("a", json!({"title": "A2"}), "y"),
        ])
        .is_err()
    );
    for id in ["", "/a", "a/", "a//b", "a/../b", "a b", "a?b"] {
        assert!(
            build(vec![guide(id, json!({"title": "A"}), "x")]).is_err(),
            "{id}"
        );
    }
    assert!(build(vec![EntryInput::data("ghosts", "a", json!({}))]).is_err());
    assert!(build(vec![EntryInput::data("guides", "a", json!({"title": "A"}))]).is_err());
    assert!(
        build(vec![EntryInput::content(
            "authors",
            "a",
            json!({"name": "A"}),
            "body"
        )])
        .is_err()
    );
}

#[test]
fn references_are_checked_at_build_and_resolve() {
    // 6.3: missing target and empty id are build errors naming the field.
    let error = build(vec![guide(
        "hello",
        json!({"title": "Hello", "author": "ghost"}),
        "x",
    )])
    .unwrap_err();
    assert!(error.to_string().contains("not_a_reference"), "{error}");
    assert!(error.to_string().contains("author"), "{error}");
    assert!(
        build(vec![guide(
            "hello",
            json!({"title": "Hello", "author": ""}),
            "x"
        )])
        .is_err()
    );

    let collections = build(vec![
        EntryInput::data("authors", "ren", json!({"name": "Ren"})),
        guide("hello", json!({"title": "Hello", "author": "ren"}), "x"),
        guide("anon", json!({"title": "Anon"}), "x"),
    ])
    .unwrap();
    let hello = collections.entry("guides", "hello", None).unwrap().unwrap();
    let author = collections
        .resolve_reference(hello, "author")
        .unwrap()
        .unwrap();
    assert_eq!(author.data()["name"], json!("Ren"));
    let anon = collections.entry("guides", "anon", None).unwrap().unwrap();
    assert!(
        collections
            .resolve_reference(anon, "author")
            .unwrap()
            .is_none()
    );
    // Undeclared field and wrong arity name the fix.
    assert!(collections.resolve_reference(hello, "title").is_err());
    assert!(collections.resolve_references(hello, "author").is_err());
    // Unknown collection names the declared ones; missing entry is None.
    let error = collections.entry("ghosts", "x", None).unwrap_err();
    assert!(error.to_string().contains("guides"), "{error}");
    assert!(collections.entry("guides", "nope", None).unwrap().is_none());
}

#[test]
fn reference_many_and_self_reference() {
    let categories = CollectionDecl::new(
        "categories",
        CollectionKind::Data,
        Runtime::Server,
        object(vec![
            ("name", string()),
            ("children", optional(array(string()))),
        ]),
    )
    .reference_many("children", "categories");
    let collections = Collections::build(
        vec![categories],
        vec![
            EntryInput::data(
                "categories",
                "root",
                json!({"name": "Root", "children": ["a", "b"]}),
            ),
            EntryInput::data("categories", "a", json!({"name": "A"})),
            EntryInput::data("categories", "b", json!({"name": "B"})),
        ],
    )
    .unwrap();
    let root = collections
        .entry("categories", "root", None)
        .unwrap()
        .unwrap();
    let children: Vec<&str> = collections
        .resolve_references(root, "children")
        .unwrap()
        .iter()
        .map(|entry| entry.id())
        .collect();
    assert_eq!(children, ["a", "b"]);
}

#[test]
fn build_runtime_is_not_readable_at_request() {
    // 6.2
    let collections = build(vec![guide("hello", json!({"title": "Hello"}), "x")]).unwrap();
    assert!(collections.collection("guides").is_ok());
    let error = collections.collection_at_request("guides").unwrap_err();
    assert!(error.to_string().contains("runtime build"), "{error}");
    assert!(
        collections
            .entry_at_request("guides", "hello", None)
            .is_err()
    );
    assert!(collections.search_at_request("guides", "x", None).is_err());
    assert!(collections.collection_at_request("authors").is_ok());
}

#[test]
fn localized_selection_and_fallback() {
    // 6.4
    let articles = CollectionDecl::new(
        "articles",
        CollectionKind::Content,
        Runtime::Server,
        object(vec![("title", string())]),
    )
    .trust(Trust::Author)
    .localized("en");
    let entry = |id: &str, locale: Option<&str>, title: &str| {
        let input = EntryInput::content("articles", id, json!({"title": title}), "body");
        match locale {
            Some(locale) => input.locale(locale),
            None => input,
        }
    };
    let collections = Collections::build(
        vec![articles],
        vec![
            entry("both", Some("en"), "Both EN"),
            entry("both", Some("ja"), "Both JA"),
            entry("en-only", Some("en"), "EN only"),
            entry("neutral", None, "Neutral"),
            entry("neutral", Some("ja"), "Neutral JA"),
            entry("ja-only", Some("ja"), "JA only"),
        ],
    )
    .unwrap();
    let ja: Vec<(&str, &str)> = collections
        .collection_for("articles", Some("ja"))
        .unwrap()
        .iter()
        .map(|e| (e.id(), e.data()["title"].as_str().unwrap()))
        .collect();
    // ja version, default fallback, locale-less priority; ja-only present.
    assert_eq!(
        ja,
        [
            ("both", "Both JA"),
            ("en-only", "EN only"),
            ("ja-only", "JA only"),
            ("neutral", "Neutral"),
        ]
    );
    // No locale: default version wins, else first locale.
    let default = collections
        .entry("articles", "ja-only", None)
        .unwrap()
        .unwrap();
    assert_eq!(default.data()["title"], json!("JA only"));
    // Requested locale with no matching/locale-less/default version: None.
    assert!(
        collections
            .entry("articles", "ja-only", Some("fr"))
            .unwrap()
            .is_none()
    );
    // Duplicate localized entry is rejected.
    let articles = CollectionDecl::new(
        "articles",
        CollectionKind::Content,
        Runtime::Server,
        object(vec![("title", string())]),
    )
    .trust(Trust::Author)
    .localized("en");
    assert!(
        Collections::build(
            vec![articles],
            vec![entry("a", Some("ja"), "A"), entry("a", Some("ja"), "A2"),],
        )
        .is_err()
    );
    // Locale on a non-localized collection is rejected.
    assert!(build(vec![guide("a", json!({"title": "A"}), "x").locale("ja")]).is_err());
}

#[test]
fn manifest_round_trip_revalidates() {
    let collections = build(vec![
        EntryInput::data("authors", "ren", json!({"name": "Ren"})),
        guide(
            "hello",
            json!({"title": "Hello", "author": "ren"}),
            "# Hello",
        ),
    ])
    .unwrap();
    let json = collections.to_manifest_json();
    let restored = Collections::from_manifest_json(vec![guides(), authors()], &json).unwrap();
    assert_eq!(restored.to_manifest_json(), json);
    assert_eq!(
        restored.collection("guides").unwrap()[0].body(),
        Some("# Hello")
    );

    for bad in [
        "not json",
        r#"{"version":2,"entries":[]}"#,
        r#"{"version":1,"entries":[],"extra":1}"#,
        r#"{"version":1,"entries":[{"collection":"guides","id":"x","data":{"title":1},"body":"b"}]}"#,
        r#"{"version":1,"entries":[{"collection":"guides","id":"x","data":{"title":"T"},"body":"b","surprise":1}]}"#,
    ] {
        assert!(
            Collections::from_manifest_json(vec![guides(), authors()], bad).is_err(),
            "{bad}"
        );
    }
}

#[test]
fn embedded_size_accounting_and_warning() {
    let small = build(vec![guide("hello", json!({"title": "Hello"}), "body")]).unwrap();
    assert!(small.embedded_bytes() > 0);
    assert_eq!(small.server_embedded_bytes(), 0); // guides is build, no authors
    assert!(small.size_warnings().is_empty());
    assert!(small.embedded_bytes_for("ghosts").is_err());

    let big_body = "x".repeat(600 * 1024);
    let server_guides = CollectionDecl::new(
        "guides",
        CollectionKind::Content,
        Runtime::Server,
        object(vec![("title", string())]),
    )
    .trust(Trust::Author);
    let big = Collections::build(
        vec![server_guides],
        vec![EntryInput::content(
            "guides",
            "big",
            json!({"title": "Big"}),
            big_body,
        )],
    )
    .unwrap();
    assert!(big.server_embedded_bytes() > kamski_content::SERVER_EMBED_WARN_BYTES);
    let warnings = big.size_warnings();
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].contains("\"guides\""), "{}", warnings[0]);
}
