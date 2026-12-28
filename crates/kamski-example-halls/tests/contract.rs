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
