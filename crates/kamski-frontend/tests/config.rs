use kamski_frontend::validate_config;
use serde_json::json;

#[test]
fn config_defaults_and_full_declaration() {
    let config = validate_config(&json!({})).unwrap();
    assert_eq!(config.lang(), "en");
    assert_eq!(config.routes_dir(), "routes");
    assert_eq!(config.endpoints_dir(), "endpoints");
    assert!(!config.openapi().enabled);
    assert!(config.csp());
    let config = validate_config(&json!({
        "site": "https://example.com/",
        "siteOverrideEnv": "SITE_URL",
        "title": "My app",
        "lang": "ja",
        "swapNavigation": true,
        "routesDir": "./src/routes/",
        "trustedClientIpHeader": "X-Real-IP",
        "openapi": {"title": "API", "version": "1.0.0"},
        "csp": false
    }))
    .unwrap();
    assert_eq!(config.site(), Some("https://example.com"));
    assert_eq!(config.routes_dir(), "src/routes");
    assert_eq!(config.trusted_client_ip_header(), Some("x-real-ip"));
    assert!(config.openapi().enabled);
    assert_eq!(config.openapi().path, "/openapi.json");
    assert!(!config.csp());
}

#[test]
fn config_refuses_unknown_keys_at_every_level() {
    for input in [
        json!({"cloudflare": {"accountId": "x"}}),
        json!({"images": {"widths": [320]}}),
        json!({"openapi": {"title": "t", "version": "1", "servers": []}}),
        json!({"nope": true}),
    ] {
        let error = validate_config(&input).unwrap_err();
        assert!(error.0.contains("unknown"), "{error:?}");
    }
}

#[test]
fn config_refuses_bad_values_and_collects_problems() {
    let error = validate_config(&json!({
        "site": "https://example.com/blog",
        "lang": "not a tag!",
        "routesDir": "/absolute",
        "publicDir": "../escape",
        "swapNavigation": "yes",
        "openapi": true
    }))
    .unwrap_err();
    for fragment in [
        "site",
        "lang",
        "routesDir",
        "publicDir",
        "swapNavigation",
        "openapi",
    ] {
        assert!(error.0.contains(fragment), "{fragment} in {error:?}");
    }
    assert!(validate_config(&json!("nope")).is_err());
    assert!(validate_config(&json!({"title": "  "})).is_err());
    assert!(validate_config(&json!({"siteOverrideEnv": "1BAD"})).is_err());
    assert!(validate_config(&json!({"trustedClientIpHeader": "bad header"})).is_err());
}

#[test]
fn config_input_is_not_mutated() {
    let input = json!({"routesDir": "./routes/", "lang": "ja"});
    let before = input.clone();
    let config = validate_config(&input).unwrap();
    assert_eq!(input, before);
    assert_eq!(config.routes_dir(), "routes");
}
