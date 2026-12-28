use std::sync::Arc;

use kamski_backend::Router;
use kamski_core::{Method, Request};
use kamski_example_halls::build_router;

#[test]
fn example_router_is_send_and_sync_and_dispatches_from_threads() {
    fn assert_send_sync<T: Send + Sync>() {}
    assert_send_sync::<Router>();
    assert_send_sync::<Arc<Router>>();

    // The example server shares one router across connection threads.
    let router = Arc::new(build_router().unwrap());
    let threads: Vec<_> = (0..4)
        .map(|_| {
            let router = Arc::clone(&router);
            std::thread::spawn(move || {
                router
                    .dispatch(&Request {
                        method: Method::Get,
                        path: "/api/halls".to_string(),
                        query: String::new(),
                        headers: Vec::new(),
                        body: Vec::new(),
                    })
                    .status
            })
        })
        .collect();
    for thread in threads {
        assert_eq!(thread.join().unwrap(), 200);
    }
}

#[test]
fn csrf_from_another_session_manager_is_a_declaration_error() {
    use kamski_auth::{SessionConfig, SessionManager, csrf_requirement, session_requirement};
    use kamski_backend::{Endpoint, HandlerResult};
    use kamski_stores::MemorySessionStore;
    use kamski_validation::{boolean, object};
    use serde_json::json;

    let manager = || {
        Arc::new(
            SessionManager::new(SessionConfig::new(
                b"contract-test-secret-at-least-32-bytes".to_vec(),
                Arc::new(MemorySessionStore::new()),
            ))
            .unwrap(),
        )
    };
    let sessions = manager();
    let other_sessions = manager();
    let result = Endpoint::builder()
        .method("POST")
        .path("/things")
        .requires(vec![
            Box::new(session_requirement(sessions)),
            Box::new(csrf_requirement(other_sessions)),
        ])
        .output(object(vec![("ok", boolean())]))
        .build(|_, _| HandlerResult::value(json!({ "ok": true })));
    let error = result.err().expect("mismatched managers must not declare");
    let message = error.to_string();
    assert!(message.starts_with("endpoint POST /things:"), "{message}");
    assert!(message.contains("\"csrf\" requires"), "{message}");
    assert!(message.contains("same instance"), "{message}");
}

#[test]
fn login_failures_are_rate_limited_per_email_and_reset_on_success() {
    use serde_json::json;

    let router = build_router().unwrap();
    let login = |email: &str, password: &str| {
        router.dispatch(&Request {
            method: Method::Post,
            path: "/api/login".to_string(),
            query: String::new(),
            headers: vec![("content-type".into(), "application/json".into())],
            body: json!({ "email": email, "password": password })
                .to_string()
                .into_bytes(),
        })
    };
    for _ in 0..4 {
        assert_eq!(login("mina@example.com", "wrong").status, 401);
    }
    // Success clears the failures window.
    assert_eq!(login("mina@example.com", "correct").status, 200);
    for _ in 0..5 {
        assert_eq!(login("mina@example.com", "wrong").status, 401);
    }
    // The sixth attempt is refused before the handler, even with
    // the right password; another email has its own bucket.
    let denied = login("mina@example.com", "correct");
    assert_eq!(denied.status, 429);
    assert!(denied.header("retry-after").is_some());
    assert_eq!(login("aya@example.com", "correct-too").status, 200);
}

#[test]
fn login_logout_are_the_auth_endpoints_with_the_same_endpoint_count() {
    let router = build_router().unwrap();
    let declarations = router.declarations();
    let paths: Vec<(&str, &str)> = declarations
        .iter()
        .map(|d| (d.method_name.as_str(), d.path.as_str()))
        .collect();
    assert_eq!(router.endpoint_count(), 5);
    for expected in [
        ("GET", "/api/halls"),
        ("POST", "/api/login"),
        ("GET", "/api/bookings"),
        ("POST", "/api/bookings"),
        ("POST", "/api/logout"),
    ] {
        assert!(paths.contains(&expected), "{paths:?}");
    }
    let login = declarations
        .iter()
        .find(|d| d.path == "/api/login")
        .unwrap();
    assert_eq!(login.rate_limits.len(), 1);
    assert_eq!(login.rate_limits[0].limit, 5);
    assert!(login.rate_limits[0].reset_on_success);
    let logout = declarations
        .iter()
        .find(|d| d.path == "/api/logout")
        .unwrap();
    assert!(logout.auth.has_session());
    assert!(logout.auth.has_csrf());
}
