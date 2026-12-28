use std::sync::Arc;

use kamski_auth::{
    PasswordHasher, PasswordHasherConfig, RoleOrder, SessionConfig, SessionManager, complete_login,
    complete_logout, csrf_requirement, logout_requirements, role_requirement, safe_return_path,
    session_requirement, sign_in_path_with_next, verify_login_credentials,
};
use kamski_core::{
    Method, Prior, Request, Requirement, Resolved, ResolvedValue, check_requirement_dependencies,
};
use kamski_stores::MemorySessionStore;
use serde_json::json;

const SECRET: &[u8] = b"test-secret-that-is-at-least-32-bytes-long";

fn manager() -> Arc<SessionManager> {
    Arc::new(
        SessionManager::new(SessionConfig::new(
            SECRET.to_vec(),
            Arc::new(MemorySessionStore::new()),
        ))
        .unwrap(),
    )
}

fn request(headers: Vec<(String, String)>) -> Request {
    Request {
        method: Method::Post,
        path: "/login".to_string(),
        query: String::new(),
        headers,
        body: Vec::new(),
    }
}

fn cookie_request(set_cookie: &str) -> Request {
    request(vec![(
        "cookie".to_string(),
        set_cookie.split(';').next().unwrap().trim().to_string(),
    )])
}

#[test]
fn role_order_declaration_and_allows() {
    let order = RoleOrder::new(
        vec!["viewer".into(), "editor".into(), "admin".into()],
        "editor",
    )
    .unwrap();
    assert!(!order.allows("viewer"));
    assert!(order.allows("editor"));
    assert!(order.allows("admin"));
    assert!(!order.allows("owner"));
    assert!(!order.allows(""));

    assert!(RoleOrder::new(vec![], "editor").is_err());
    assert!(RoleOrder::new(vec!["editor".into(), "editor".into()], "editor").is_err());
    assert!(RoleOrder::new(vec!["".into()], "").is_err());
    assert!(RoleOrder::new(vec!["viewer".into()], "editor").is_err());
}

#[test]
fn role_requirement_resolves_against_the_session() {
    let manager = manager();
    let session_req = session_requirement(manager.clone());
    let role_req = role_requirement(
        manager.clone(),
        vec!["viewer".into(), "editor".into(), "admin".into()],
        "editor",
    )
    .unwrap();
    assert_eq!(role_req.name(), "role");
    assert_eq!(role_req.requires(), [manager.session_capability()]);

    // Declaration-time checking accepts session-then-role and
    // rejects role without (or before) its session.
    let ok: Vec<Box<dyn Requirement>> = vec![
        Box::new(session_requirement(manager.clone())),
        Box::new(role_requirement(manager.clone(), vec!["editor".into()], "editor").unwrap()),
    ];
    assert!(check_requirement_dependencies("endpoint POST /x", &ok).is_ok());
    let reversed: Vec<Box<dyn Requirement>> = vec![
        Box::new(role_requirement(manager.clone(), vec!["editor".into()], "editor").unwrap()),
        Box::new(session_requirement(manager.clone())),
    ];
    assert!(check_requirement_dependencies("endpoint POST /x", &reversed).is_err());
    let logout = logout_requirements(manager.clone());
    assert!(check_requirement_dependencies("endpoint POST /logout", &logout).is_ok());

    let resolve_role = |data: serde_json::Value| {
        let created = manager.create_session(data).unwrap();
        let req = cookie_request(&created.set_cookie);
        let session_value = session_req.resolve(&req, &Prior::empty()).unwrap();
        let prior = Resolved::new(vec![ResolvedValue::new(
            "session",
            session_req.provides().to_vec(),
            session_value,
        )]);
        role_req.resolve(&req, &prior.prior())
    };
    assert_eq!(
        resolve_role(json!({ "role": "admin" })).unwrap(),
        json!({ "role": "admin" })
    );
    for data in [
        json!({ "role": "viewer" }),
        json!({ "role": "owner" }),
        json!({ "role": 3 }),
        json!({}),
    ] {
        let Err(response) = resolve_role(data) else {
            panic!("role must be rejected");
        };
        assert_eq!(response.status, 403);
    }
    // No prior session fails closed.
    assert!(role_req.resolve(&request(vec![]), &Prior::empty()).is_err());
}

#[test]
fn login_rotates_and_logout_hooks_then_destroys() {
    let manager = manager();
    let anonymous = manager.create_session(json!({ "cart": [1] })).unwrap();
    let req = cookie_request(&anonymous.set_cookie);
    let created = complete_login(&manager, Some(&req), json!({ "userId": "u1" })).unwrap();
    assert_ne!(created.session.id, anonymous.session.id);
    assert!(
        manager.read_session(&req).unwrap().is_none(),
        "pre-login id is dead"
    );

    let req = cookie_request(&created.set_cookie);
    let mut hooked_user = None;
    let clearing = complete_logout(&manager, &req, |session| {
        hooked_user = session.map(|session| session.data["userId"].clone());
    })
    .unwrap();
    assert_eq!(hooked_user, Some(json!("u1")));
    assert_eq!(clearing.len(), 2);
    assert!(manager.read_session(&req).unwrap().is_none());

    // Idempotent without a session; the hook sees None.
    let mut hooked = true;
    let clearing = complete_logout(&manager, &req, |session| {
        hooked = session.is_some();
    })
    .unwrap();
    assert!(!hooked);
    assert_eq!(clearing.len(), 2);
}

#[test]
fn credential_verification_is_uniform() {
    let hasher = PasswordHasher::new(PasswordHasherConfig {
        iterations: 1000,
        ..PasswordHasherConfig::default()
    })
    .unwrap();
    let stored = hasher.hash("password");
    assert!(verify_login_credentials(&hasher, "password", Some(&stored)));
    assert!(!verify_login_credentials(&hasher, "wrong", Some(&stored)));
    assert!(!verify_login_credentials(&hasher, "password", None));
}

#[test]
fn return_paths_are_same_origin_only() {
    for (candidate, expected) in [
        (Some("/ok"), "/ok"),
        (Some("/ok?x=1#frag"), "/ok?x=1#frag"),
        (Some("https://evil.example"), "/home"),
        (Some("//evil.example"), "/home"),
        (Some("/\\evil.example"), "/home"),
        (Some("relative/path"), "/home"),
        (Some(""), "/home"),
        (Some("/ok path"), "/home"),
        (Some("/ok%0aSet-Cookie:x"), "/home"),
        (Some("/ok%5cevil"), "/home"),
        (None, "/home"),
    ] {
        assert_eq!(
            safe_return_path(candidate, "/home"),
            expected,
            "{candidate:?}"
        );
    }
    assert_eq!(safe_return_path(None, "https://evil.example"), "/");
}

#[test]
fn sign_in_path_next_parameter() {
    assert_eq!(sign_in_path_with_next("/login", "/ok"), "/login?next=/ok");
    assert_eq!(
        sign_in_path_with_next("/login?lang=ja", "/ok?x=1&y=2"),
        "/login?lang=ja&next=/ok%3Fx%3D1%26y%3D2"
    );
    assert_eq!(
        sign_in_path_with_next("/login#top", "/ok"),
        "/login?next=/ok#top"
    );
    assert_eq!(
        sign_in_path_with_next("/login?next=/already", "/ok"),
        "/login?next=/already"
    );
    assert_eq!(sign_in_path_with_next("/login", "/login"), "/login");
    assert_eq!(sign_in_path_with_next("/login", "/login?x=1"), "/login");
    // The CSRF requirement type is part of the public surface.
    let _ = csrf_requirement(manager());
}
