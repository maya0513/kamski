use kamski_frontend::{
    Frontend, HeaderRule, Method, Page, RenderMode, Request, StaticAsset, StaticResolver,
    StaticResolverConfig, mime_for_path, normalize_static_path,
};
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

fn resolver(files: Vec<(&str, StaticAsset)>, config: StaticResolverConfig) -> Arc<StaticResolver> {
    let map: HashMap<String, StaticAsset> = files
        .into_iter()
        .map(|(path, asset)| (path.to_string(), asset))
        .collect();
    Arc::new(
        StaticResolver::new(Arc::new(move |path: &str| map.get(path).cloned()), config).unwrap(),
    )
}

fn asset(text: &str) -> StaticAsset {
    StaticAsset::new(text.as_bytes().to_vec())
}

#[test]
fn mime_table_is_case_insensitive_and_broad() {
    assert_eq!(mime_for_path("/a.HTML"), "text/html; charset=utf-8");
    assert_eq!(mime_for_path("/a.Css"), "text/css; charset=utf-8");
    assert_eq!(mime_for_path("/a.JS"), "text/javascript; charset=utf-8");
    assert_eq!(mime_for_path("/a.svg"), "image/svg+xml; charset=utf-8");
    assert_eq!(mime_for_path("/a.wasm"), "application/wasm");
    assert_eq!(mime_for_path("/a.woff2"), "font/woff2");
    assert_eq!(mime_for_path("/a.unknown"), "application/octet-stream");
    assert_eq!(mime_for_path("/noext"), "application/octet-stream");
    // At least the 43-extension table the spec calls for.
    let extensions = [
        "html",
        "htm",
        "css",
        "js",
        "mjs",
        "json",
        "map",
        "webmanifest",
        "txt",
        "md",
        "csv",
        "xml",
        "rss",
        "atom",
        "svg",
        "png",
        "jpg",
        "jpeg",
        "gif",
        "webp",
        "avif",
        "ico",
        "bmp",
        "tif",
        "tiff",
        "woff",
        "woff2",
        "ttf",
        "otf",
        "eot",
        "pdf",
        "zip",
        "gz",
        "tar",
        "wasm",
        "mp3",
        "ogg",
        "wav",
        "flac",
        "mp4",
        "webm",
        "mov",
        "yaml",
        "yml",
        "toml",
    ];
    assert!(extensions.len() >= 43);
    for ext in extensions {
        assert_ne!(
            mime_for_path(&format!("/a.{ext}")),
            "application/octet-stream",
            "{ext}"
        );
    }
}

#[test]
fn serves_with_cache_rules_and_svg_sandbox() {
    let resolver = resolver(
        vec![
            ("/index.html", asset("<h1>hi</h1>")),
            ("/app.1a2b3c4d.js", asset("code")),
            ("/style.css", asset("css")),
            ("/logo.svg", asset("<svg/>")),
            ("/_kamski/chunk.js", asset("chunk")),
        ],
        StaticResolverConfig::default(),
    );
    let root = resolver.resolve(Method::Get, "/").unwrap();
    assert_eq!(
        root.header("content-type"),
        Some("text/html; charset=utf-8")
    );
    assert_eq!(root.header("cache-control"), Some("no-cache"));
    let js = resolver.resolve(Method::Get, "/app.1a2b3c4d.js").unwrap();
    assert_eq!(
        js.header("cache-control"),
        Some("public, max-age=31536000, immutable")
    );
    let chunk = resolver.resolve(Method::Get, "/_kamski/chunk.js").unwrap();
    assert_eq!(
        chunk.header("cache-control"),
        Some("public, max-age=31536000, immutable")
    );
    let css = resolver.resolve(Method::Get, "/style.css").unwrap();
    assert_eq!(css.header("cache-control"), Some("public, max-age=3600"));
    assert_eq!(css.header("x-content-type-options"), Some("nosniff"));
    let svg = resolver.resolve(Method::Get, "/logo.svg").unwrap();
    assert_eq!(
        svg.header("content-security-policy"),
        Some("default-src 'none'; sandbox")
    );
    // HEAD keeps headers, drops body; POST falls through.
    let head = resolver.resolve(Method::Head, "/style.css").unwrap();
    assert!(head.body.is_empty());
    assert_eq!(head.header("content-length"), Some("3"));
    assert!(resolver.resolve(Method::Post, "/style.css").is_none());
}

#[test]
fn supplied_content_type_is_normalized_and_wins() {
    let resolver = resolver(
        vec![(
            "/data.bin",
            StaticAsset::typed(b"x".to_vec(), "Application/JSON; Charset=UTF-8"),
        )],
        StaticResolverConfig::default(),
    );
    let response = resolver.resolve(Method::Get, "/data.bin").unwrap();
    assert_eq!(
        response.header("content-type"),
        Some("application/json; Charset=UTF-8")
    );
}

#[test]
fn traversal_reserved_and_dotfiles_are_refused() {
    let resolver = resolver(
        vec![
            ("/secret.txt", asset("s")),
            ("/_headers", asset("h")),
            ("/.git/config", asset("g")),
            ("/.well-known/security.txt", asset("ok")),
        ],
        StaticResolverConfig::default(),
    );
    for path in [
        "/../secret.txt",
        "/a/../../secret.txt",
        "/%2e%2e/secret.txt",
        "/a%2fb.txt",
        "/_headers",
        "/x/_redirects",
        "/.git/config",
        "/back\\slash.txt",
        "relative.txt",
    ] {
        assert!(resolver.resolve(Method::Get, path).is_none(), "{path}");
        assert!(normalize_static_path(path).is_none(), "{path}");
    }
    assert!(
        resolver
            .resolve(Method::Get, "/.well-known/security.txt")
            .is_some()
    );
}

#[test]
fn candidates_probe_in_order_and_only_once() {
    let probes = Arc::new(AtomicUsize::new(0));
    let counter = probes.clone();
    let resolver = StaticResolver::new(
        Arc::new(move |path: &str| {
            counter.fetch_add(1, Ordering::SeqCst);
            match path {
                "/about.html" => Some(asset("about")),
                "/docs/index.html" => Some(asset("docs")),
                _ => None,
            }
        }),
        StaticResolverConfig::default(),
    )
    .unwrap();
    assert_eq!(
        resolver.resolve(Method::Get, "/about").unwrap().body,
        b"about"
    );
    assert_eq!(
        resolver.resolve(Method::Get, "/docs").unwrap().body,
        b"docs"
    );
    assert!(resolver.resolve(Method::Get, "/missing").is_none());
    let after_first = probes.load(Ordering::SeqCst);
    // Second round is served from the probe cache, misses included.
    assert!(resolver.resolve(Method::Get, "/about").is_some());
    assert!(resolver.resolve(Method::Get, "/missing").is_none());
    assert_eq!(probes.load(Ordering::SeqCst), after_first);
}

#[test]
fn oversize_assets_are_served_uncached_and_cap_evicts_oldest() {
    let config = StaticResolverConfig {
        cache_max_bytes: 4,
        ..StaticResolverConfig::default()
    };
    let probes = Arc::new(AtomicUsize::new(0));
    let counter = probes.clone();
    let resolver = StaticResolver::new(
        Arc::new(move |path: &str| {
            counter.fetch_add(1, Ordering::SeqCst);
            Some(asset(match path {
                "/big.txt" => "123456",
                _ => "ab",
            }))
        }),
        config,
    )
    .unwrap();
    assert!(resolver.resolve(Method::Get, "/big.txt").is_some());
    assert!(resolver.resolve(Method::Get, "/big.txt").is_some());
    assert_eq!(probes.load(Ordering::SeqCst), 2, "oversize re-probes");
    assert!(resolver.resolve(Method::Get, "/a.txt").is_some());
    assert!(resolver.resolve(Method::Get, "/b.txt").is_some());
    assert!(resolver.resolve(Method::Get, "/c.txt").is_some());
    let before = probes.load(Ordering::SeqCst);
    assert!(resolver.resolve(Method::Get, "/c.txt").is_some());
    assert_eq!(probes.load(Ordering::SeqCst), before, "newest stays");
    assert!(resolver.resolve(Method::Get, "/a.txt").is_some());
    assert!(probes.load(Ordering::SeqCst) > before, "oldest evicted");
}

#[test]
fn header_rules_splat_placeholder_detach_and_withdrawal() {
    let config = StaticResolverConfig {
        header_rules: vec![
            HeaderRule::new("/img/*", vec![("x-path", ":splat")]),
            HeaderRule::new(
                "/users/:id/avatar.png",
                vec![("x-user", ":id"), ("cache-control", "private")],
            ),
            HeaderRule::new("/plain.txt", vec![("x-a", "1")]).detach(),
        ],
        ..StaticResolverConfig::default()
    };
    let resolver = resolver(
        vec![
            ("/img/logo.png", asset("p")),
            ("/users/42/avatar.png", asset("p")),
            ("/plain.txt", asset("p")),
        ],
        config,
    );
    let img = resolver.resolve(Method::Get, "/img/logo.png").unwrap();
    assert_eq!(img.header("x-path"), Some("logo.png"));
    assert_eq!(img.header("cache-control"), Some("public, max-age=3600"));
    let avatar = resolver
        .resolve(Method::Get, "/users/42/avatar.png")
        .unwrap();
    assert_eq!(avatar.header("x-user"), Some("42"));
    assert_eq!(avatar.header("cache-control"), Some("private"));
    let plain = resolver.resolve(Method::Get, "/plain.txt").unwrap();
    assert_eq!(plain.header("x-a"), Some("1"));
    assert_eq!(plain.header("cache-control"), None, "detach drops managed");
    assert_eq!(plain.header("x-content-type-options"), Some("nosniff"));
}

#[test]
fn malformed_header_rules_are_declaration_errors() {
    for rule in [
        HeaderRule::new("relative/*", vec![]),
        HeaderRule::new("/a/*/b", vec![]),
        HeaderRule::new("/a/:", vec![]),
        HeaderRule::new("/a/*", vec![("x-a", ":missing")]),
        HeaderRule::new("/a/*", vec![("bad header", "1")]),
    ] {
        let config = StaticResolverConfig {
            header_rules: vec![rule],
            ..StaticResolverConfig::default()
        };
        assert!(StaticResolver::new(Arc::new(|_: &str| None), config).is_err());
    }
}

#[test]
fn dispatch_serves_static_before_pages() {
    let resolver = resolver(
        vec![("/robots.txt", asset("User-agent: *"))],
        StaticResolverConfig::default(),
    );
    let page = Page::builder("/robots.txt")
        .render_mode(RenderMode::Server)
        .render(|_| Ok(kamski_frontend::Html::text("page")))
        .build()
        .unwrap();
    let frontend = Frontend::builder()
        .page(page)
        .static_files(resolver)
        .build()
        .unwrap();
    let response = frontend.dispatch(&Request::new(
        Method::Get,
        "/robots.txt",
        "",
        vec![],
        vec![],
    ));
    assert_eq!(response.body, b"User-agent: *");
    let post = frontend.dispatch(&Request::new(
        Method::Post,
        "/robots.txt",
        "",
        vec![],
        vec![],
    ));
    assert_eq!(post.status, 404, "POST never serves static");
}
