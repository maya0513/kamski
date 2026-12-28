use std::sync::Arc;

use kamski_auth::{SameSite, SessionConfig, SessionManager, csrf_requirement, session_requirement};
use kamski_core::{Capability, Method, Prior, Request, Requirement, Resolved, ResolvedValue};
use kamski_stores::MemorySessionStore;
use serde_json::json;

const SECRET: &[u8] = b"test-secret-that-is-at-least-32-bytes-long";

fn manager() -> Arc<SessionManager> {
    let store = Arc::new(MemorySessionStore::new());
    Arc::new(SessionManager::new(SessionConfig::new(SECRET.to_vec(), store)).unwrap())
}

fn request(headers: Vec<(String, String)>) -> Request {
    Request {
        method: Method::Get,
        path: "/api/bookings".to_string(),
        query: String::new(),
        headers,
        body: Vec::new(),
    }
}

fn cookie_header(set_cookie: &str) -> (String, String) {
    let pair = set_cookie.split(';').next().unwrap().trim().to_string();
    ("cookie".to_string(), pair)
}

#[test]
fn short_secret_is_a_declaration_error() {
    let store = Arc::new(MemorySessionStore::new());
    let result = SessionManager::new(SessionConfig::new(b"short".to_vec(), store));
    let Err(error) = result else {
        panic!("a short secret must be rejected");
    };
    assert!(error.to_string().contains("32 bytes"), "{error}");
}

#[test]
fn created_session_round_trips_through_the_cookie() {
    let manager = manager();
    let created = manager
        .create_session(json!({ "userId": "u1", "name": "Mina" }))
        .unwrap();
    assert!(created.set_cookie.contains("kamski_session="));
    assert!(created.set_cookie.contains("Path=/"));
    assert!(created.set_cookie.contains("HttpOnly"));
    assert!(created.set_cookie.contains("SameSite=Lax"));
    assert!(created.set_cookie.contains("Secure"));
    assert!(!created.set_cookie.contains("Max-Age"));
    assert!(created.csrf_set_cookie.contains("kamski_csrf="));
    assert!(!created.csrf_set_cookie.contains("HttpOnly"));

    let req = request(vec![cookie_header(&created.set_cookie)]);
    let session = manager.read_session(&req).unwrap().unwrap();
    assert_eq!(session.id, created.session.id);
    assert_eq!(session.data["userId"], json!("u1"));
    let csrf_value = created
        .csrf_set_cookie
        .split(';')
        .next()
        .unwrap()
        .split_once('=')
        .unwrap()
        .1;
    assert_eq!(csrf_value, manager.csrf_token(&session.id));
}

#[test]
fn ttl_adds_max_age_and_same_site_and_secure_are_configurable() {
    let store = Arc::new(MemorySessionStore::new());
    let mut config = SessionConfig::new(SECRET.to_vec(), store);
    config.cookie_name = "community_halls_session".to_string();
    config.ttl_seconds = Some(3600);
    config.secure = false;
    config.same_site = SameSite::Strict;
    let manager = SessionManager::new(config).unwrap();
    let created = manager.create_session(json!({})).unwrap();
    assert!(created.set_cookie.starts_with("community_halls_session="));
    assert!(created.set_cookie.contains("Max-Age=3600"));
    assert!(created.set_cookie.contains("SameSite=Strict"));
    assert!(!created.set_cookie.contains("Secure"));
}

#[test]
fn tampered_or_duplicate_or_unknown_cookies_read_as_no_session() {
    let manager = manager();
    let created = manager.create_session(json!({ "userId": "u1" })).unwrap();
    let pair = created.set_cookie.split(';').next().unwrap().to_string();

    let mut tampered = pair.clone();
    tampered.push('x');
    assert!(
        manager
            .read_session(&request(vec![("cookie".into(), tampered)]))
            .unwrap()
            .is_none()
    );

    let shortened = &pair[..pair.len() - 4];
    assert!(
        manager
            .read_session(&request(vec![("cookie".into(), shortened.to_string())]))
            .unwrap()
            .is_none()
    );

    let duplicate = format!("{pair}; {pair}");
    assert!(
        manager
            .read_session(&request(vec![("cookie".into(), duplicate)]))
            .unwrap()
            .is_none()
    );

    assert!(manager.read_session(&request(vec![])).unwrap().is_none());
    assert!(
        manager
            .read_session(&request(vec![("cookie".into(), "other=1".into())]))
            .unwrap()
            .is_none()
    );
    assert!(
        manager
            .read_session(&request(vec![(
                "cookie".into(),
                "kamski_session=not-a-uuid.signature".into()
            )]))
            .unwrap()
            .is_none()
    );
}

#[test]
fn update_and_destroy_are_visible_on_the_next_read() {
    let manager = manager();
    let created = manager.create_session(json!({ "userId": "u1" })).unwrap();
    let req = request(vec![cookie_header(&created.set_cookie)]);

    manager
        .update_session(&created.session.id, json!({ "userId": "u2" }))
        .unwrap();
    assert_eq!(
        manager.read_session(&req).unwrap().unwrap().data["userId"],
        json!("u2")
    );

    let clearing = manager.destroy_session(&req).unwrap();
    assert_eq!(clearing.len(), 2);
    assert!(clearing.iter().all(|c| c.contains("Max-Age=0")));
    assert!(clearing[0].starts_with("kamski_session=;"));
    assert!(clearing[1].starts_with("kamski_csrf=;"));
    assert!(manager.read_session(&req).unwrap().is_none());

    // Destroying again is idempotent and still returns clearing cookies.
    assert_eq!(manager.destroy_session(&req).unwrap().len(), 2);
    assert_eq!(manager.destroy_session_by_id("missing").unwrap().len(), 2);
}

#[test]
fn requirements_resolve_session_then_csrf() {
    let manager = manager();
    let created = manager.create_session(json!({ "userId": "u1" })).unwrap();
    let session_req = session_requirement(manager.clone());
    let csrf_req = csrf_requirement(manager.clone());
    assert_eq!(session_req.name(), "session");
    assert_eq!(csrf_req.name(), "csrf");
    // CSRF requires the session capability of the same manager
    // instance, and provides its own capability under that instance.
    assert_eq!(session_req.provides(), [manager.session_capability()]);
    assert_eq!(csrf_req.requires(), [manager.session_capability()]);
    assert_eq!(csrf_req.provides(), [manager.csrf_capability()]);
    assert_ne!(manager.instance_id(), 0);
    let other = crate::manager();
    assert_ne!(other.instance_id(), manager.instance_id());
    assert!(
        !csrf_req.requires()[0].is_satisfied_by(other.session_capability()),
        "another manager's session must not satisfy this CSRF requirement"
    );
    assert_eq!(
        Capability::any("session").instance,
        0,
        "instance 0 in a requirement means any instance"
    );

    let anonymous = request(vec![]);
    let Err(response) = session_req.resolve(&anonymous, &Prior::empty()) else {
        panic!("anonymous request must be rejected");
    };
    assert_eq!(response.status, 401);

    let req = request(vec![cookie_header(&created.set_cookie)]);
    let session_value = session_req.resolve(&req, &Prior::empty()).unwrap();
    assert_eq!(session_value["data"]["userId"], json!("u1"));

    let prior = Resolved::new(vec![ResolvedValue::new(
        "session",
        session_req.provides().to_vec(),
        session_value.clone(),
    )]);
    let Err(response) = csrf_req.resolve(&req, &prior.prior()) else {
        panic!("missing CSRF token must be rejected");
    };
    assert_eq!(response.status, 403);

    let token = manager.csrf_token(&created.session.id);
    // A valid token without an Origin header is rejected: the origin
    // check is required by default and fails closed.
    let req = request(vec![
        cookie_header(&created.set_cookie),
        ("x-csrf-token".into(), token.clone()),
    ]);
    let Err(response) = csrf_req.resolve(&req, &prior.prior()) else {
        panic!("CSRF without an Origin header must be rejected");
    };
    assert_eq!(response.status, 403);

    let req = request(vec![
        cookie_header(&created.set_cookie),
        ("x-csrf-token".into(), token),
        ("origin".into(), "https://halls.example".into()),
        ("host".into(), "halls.example".into()),
    ]);
    assert_eq!(csrf_req.resolve(&req, &prior.prior()).unwrap(), json!(true));

    // Without a prior session value the CSRF check fails closed.
    let Err(response) = csrf_req.resolve(&req, &Prior::empty()) else {
        panic!("CSRF without a session must be rejected");
    };
    assert_eq!(response.status, 403);
}

#[test]
fn manager_requirements_and_store_are_send_and_sync() {
    fn assert_send_sync<T: Send + Sync>() {}
    assert_send_sync::<SessionManager>();
    assert_send_sync::<Arc<SessionManager>>();
    assert_send_sync::<kamski_auth::SessionRequirement>();
    assert_send_sync::<kamski_auth::CsrfRequirement>();
    assert_send_sync::<MemorySessionStore>();
    assert_send_sync::<Arc<dyn kamski_stores::SessionStore>>();
    assert_send_sync::<Box<dyn Requirement>>();
}
