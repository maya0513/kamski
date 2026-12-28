use kamski_auth::{OriginRejection, check_origin, check_request_origin};
use kamski_core::{Method, Request};

#[test]
fn matching_origins_are_allowed() {
    for (origin, host, scheme) in [
        ("https://example.com", "example.com", "https"),
        ("https://example.com/", "example.com", "https"),
        ("https://EXAMPLE.com", "example.COM", "https"),
        ("https://example.com.", "example.com", "https"),
        ("https://example.com", "example.com.", "https"),
        ("https://example.com:443", "example.com", "https"),
        ("https://example.com", "example.com:443", "https"),
        ("http://example.com:80", "example.com", "http"),
        ("https://example.com:8443", "example.com:8443", "https"),
        ("http://localhost:3000", "localhost:3000", "http"),
        ("https://127.0.0.1:8443", "127.0.0.1:8443", "https"),
        ("https://[::1]:8443", "[::1]:8443", "https"),
        ("https://[2001:DB8::1]", "[2001:db8::1]", "https"),
    ] {
        assert_eq!(
            check_origin(Some(origin), Some(host), scheme),
            Ok(()),
            "{origin} vs {host} ({scheme})"
        );
    }
}

#[test]
fn missing_or_malformed_origins_are_rejected() {
    for origin in [
        None,
        Some(""),
        Some("null"),
        Some("example.com"),
        Some("//example.com"),
        Some("https://"),
        Some("https://user@example.com"),
        Some("https://example.com/path"),
        Some("https://example.com?x=1"),
        Some("https://example.com#frag"),
        Some("https://exa mple.com"),
        Some("https://exa_mple.com"),
        Some("https://example..com"),
        Some("https://-example.com"),
        Some("https://example.com:0"),
        Some("https://example.com:65536"),
        Some("https://example.com:0443"),
        Some("https://example.com:https"),
        Some("https://999.1.1.1"),
        Some("https://%65xample.com"),
    ] {
        assert!(
            check_origin(origin, Some("example.com"), "https").is_err(),
            "{origin:?} must be rejected"
        );
    }
    assert_eq!(
        check_origin(None, Some("example.com"), "https"),
        Err(OriginRejection::MissingOrigin)
    );
    assert_eq!(
        check_origin(Some("ftp://example.com"), Some("example.com"), "https"),
        Err(OriginRejection::UnsupportedScheme)
    );
}

#[test]
fn missing_or_malformed_hosts_are_rejected() {
    for host in [
        None,
        Some(""),
        Some("exa mple.com"),
        Some("example.com/path"),
        Some("example.com:0"),
        Some("example.com:99999"),
        Some("[::1"),
        Some("::1"),
    ] {
        assert!(
            check_origin(Some("https://example.com"), host, "https").is_err(),
            "host {host:?} must be rejected"
        );
    }
    assert_eq!(
        check_origin(Some("https://example.com"), None, "https"),
        Err(OriginRejection::MissingHost)
    );
}

#[test]
fn scheme_host_and_port_differences_are_rejected() {
    for (origin, host, scheme, expected) in [
        (
            "http://example.com",
            "example.com",
            "https",
            OriginRejection::SchemeMismatch,
        ),
        (
            "https://example.com",
            "example.com",
            "http",
            OriginRejection::SchemeMismatch,
        ),
        (
            "https://sub.example.com",
            "example.com",
            "https",
            OriginRejection::AuthorityMismatch,
        ),
        (
            "https://example.com",
            "sub.example.com",
            "https",
            OriginRejection::AuthorityMismatch,
        ),
        (
            "https://example.com.evil.example",
            "example.com",
            "https",
            OriginRejection::AuthorityMismatch,
        ),
        (
            "https://example.com:8443",
            "example.com",
            "https",
            OriginRejection::AuthorityMismatch,
        ),
        (
            "https://example.com",
            "example.com:8443",
            "https",
            OriginRejection::AuthorityMismatch,
        ),
        (
            "http://example.com:443",
            "example.com",
            "http",
            OriginRejection::AuthorityMismatch,
        ),
    ] {
        assert_eq!(
            check_origin(Some(origin), Some(host), scheme),
            Err(expected),
            "{origin} vs {host} ({scheme})"
        );
    }
}

#[test]
fn duplicate_headers_are_rejected() {
    let request = |headers: Vec<(String, String)>| Request {
        method: Method::Post,
        path: "/".to_string(),
        query: String::new(),
        headers,
        body: Vec::new(),
    };
    let duplicate_origin = request(vec![
        ("origin".into(), "https://example.com".into()),
        ("origin".into(), "https://example.com".into()),
        ("host".into(), "example.com".into()),
    ]);
    assert_eq!(
        check_request_origin(&duplicate_origin, "https"),
        Err(OriginRejection::DuplicateOrigin)
    );
    let duplicate_host = request(vec![
        ("origin".into(), "https://example.com".into()),
        ("host".into(), "example.com".into()),
        ("host".into(), "example.com".into()),
    ]);
    assert_eq!(
        check_request_origin(&duplicate_host, "https"),
        Err(OriginRejection::DuplicateHost)
    );
}
