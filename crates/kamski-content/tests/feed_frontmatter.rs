use kamski_content::{
    Feed, FeedItem, normalize_frontmatter, parse_yaml_scalar, render_atom, render_rss,
    split_frontmatter, validate_feed_path,
};
use serde_json::json;

fn feed() -> Feed {
    Feed {
        title: "Articles & Notes".into(),
        link: "https://example.com/".into(),
        description: Some("Latest <articles>".into()),
        language: Some("ja".into()),
        updated: Some("2026-12-28T15:00:00+09:00".into()),
    }
}

fn items() -> Vec<FeedItem> {
    vec![FeedItem {
        title: "Hello \"world\"".into(),
        link: "https://example.com/articles/hello".into(),
        description: Some("First".into()),
        published: Some("2026-12-28T15:00:00+09:00".into()),
        id: None,
    }]
}

#[test]
fn rss_rendering_escapes_and_converts_dates() {
    let rss = render_rss(&feed(), &items()).unwrap();
    assert!(rss.contains("<rss version=\"2.0\">"), "{rss}");
    assert!(rss.contains("<title>Articles &amp; Notes</title>"), "{rss}");
    assert!(
        rss.contains("<description>Latest &lt;articles&gt;</description>"),
        "{rss}"
    );
    assert!(rss.contains("<language>ja</language>"), "{rss}");
    // 2026-12-28 is a Monday; +09:00 15:00 is 06:00 GMT.
    assert!(
        rss.contains("<pubDate>Mon, 28 Dec 2026 06:00:00 GMT</pubDate>"),
        "{rss}"
    );
    assert!(
        rss.contains("<guid>https://example.com/articles/hello</guid>"),
        "{rss}"
    );
}

#[test]
fn atom_rendering() {
    let atom = render_atom(&feed(), &items()).unwrap();
    assert!(
        atom.contains("<feed xmlns=\"http://www.w3.org/2005/Atom\">"),
        "{atom}"
    );
    assert!(
        atom.contains("<link href=\"https://example.com/\"/>"),
        "{atom}"
    );
    assert!(
        atom.contains("<published>2026-12-28T15:00:00+09:00</published>"),
        "{atom}"
    );
    assert!(
        atom.contains("<subtitle>Latest &lt;articles&gt;</subtitle>"),
        "{atom}"
    );
}

#[test]
fn feed_validation() {
    assert!(validate_feed_path("/feed.xml").is_ok());
    for path in ["feed.xml", "/feed", "/../feed.xml", "/feed.xml?x=1", "/"] {
        assert!(validate_feed_path(path).is_err(), "{path}");
    }
    // Relative link, empty title, bad date.
    let mut bad = feed();
    bad.link = "/articles".into();
    assert!(render_rss(&bad, &items()).is_err());
    let mut bad = feed();
    bad.title = "  ".into();
    assert!(render_atom(&bad, &items()).is_err());
    let mut bad_items = items();
    bad_items[0].published = Some("2026-02-30T00:00:00Z".into());
    assert!(render_rss(&feed(), &bad_items).is_err());
    bad_items[0].published = Some("yesterday".into());
    assert!(render_atom(&feed(), &bad_items).is_err());
    // Date crossing a year boundary in GMT conversion.
    let mut boundary = items();
    boundary[0].published = Some("2027-01-01T00:30:00+09:00".into());
    let rss = render_rss(&feed(), &boundary).unwrap();
    assert!(
        rss.contains("<pubDate>Thu, 31 Dec 2026 15:30:00 GMT</pubDate>"),
        "{rss}"
    );
}

#[test]
fn split_frontmatter_cases() {
    let split = split_frontmatter("---\ntitle: Hello\n---\n# Body\n").unwrap();
    assert_eq!(split.frontmatter, Some("title: Hello\n"));
    assert_eq!(split.body, "# Body\n");

    let split = split_frontmatter("# No frontmatter\n").unwrap();
    assert_eq!(split.frontmatter, None);
    assert_eq!(split.body, "# No frontmatter\n");

    // CRLF, BOM, `...` closer, empty block.
    let split = split_frontmatter("\u{feff}---\r\ntitle: Hi\r\n...\r\nBody").unwrap();
    assert_eq!(split.frontmatter, Some("title: Hi\r\n"));
    assert_eq!(split.body, "Body");
    let split = split_frontmatter("---\n---\nBody").unwrap();
    assert_eq!(split.frontmatter, Some(""));

    // Unclosed block is an error, not body. A fence later in the file is
    // a thematic break, not frontmatter.
    assert!(split_frontmatter("---\ntitle: Hello\n# Body\n").is_err());
    let split = split_frontmatter("Intro\n\n---\n\nMore\n").unwrap();
    assert_eq!(split.frontmatter, None);
}

#[test]
fn normalize_frontmatter_contract() {
    assert_eq!(normalize_frontmatter(json!(null)).unwrap(), json!({}));
    assert_eq!(
        normalize_frontmatter(json!({"title": "Hi"})).unwrap(),
        json!({"title": "Hi"})
    );
    assert!(normalize_frontmatter(json!(["a"])).is_err());
    assert!(normalize_frontmatter(json!("title")).is_err());
}

#[test]
fn yaml_scalar_typing_rules() {
    assert_eq!(parse_yaml_scalar("").unwrap(), json!(null));
    assert_eq!(parse_yaml_scalar("~").unwrap(), json!(null));
    assert_eq!(parse_yaml_scalar("true").unwrap(), json!(true));
    assert_eq!(parse_yaml_scalar("FALSE").unwrap(), json!(false));
    // YAML 1.2: these are strings, not booleans.
    assert_eq!(parse_yaml_scalar("yes").unwrap(), json!("yes"));
    assert_eq!(parse_yaml_scalar("on").unwrap(), json!("on"));
    assert_eq!(parse_yaml_scalar("42").unwrap(), json!(42));
    assert_eq!(parse_yaml_scalar("-7").unwrap(), json!(-7));
    assert_eq!(parse_yaml_scalar("0x1F").unwrap(), json!(31));
    assert_eq!(parse_yaml_scalar("0o17").unwrap(), json!(15));
    assert_eq!(parse_yaml_scalar("1_000").unwrap(), json!(1000));
    assert_eq!(parse_yaml_scalar("012").unwrap(), json!(12));
    assert_eq!(parse_yaml_scalar("2.5").unwrap(), json!(2.5));
    assert_eq!(parse_yaml_scalar("1e3").unwrap(), json!(1000.0));
    assert_eq!(parse_yaml_scalar(".5").unwrap(), json!(0.5));
    // Dates stay strings; non-finite numbers are rejected.
    assert_eq!(
        parse_yaml_scalar("2026-12-28").unwrap(),
        json!("2026-12-28")
    );
    assert!(parse_yaml_scalar(".inf").is_err());
    assert!(parse_yaml_scalar(".nan").is_err());
    assert_eq!(
        parse_yaml_scalar("hello world").unwrap(),
        json!("hello world")
    );
}
