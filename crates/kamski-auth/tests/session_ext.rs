use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use kamski_auth::{MAX_PREVIOUS_SECRETS, SessionConfig, SessionManager};
use kamski_core::{Method, Request};
use kamski_stores::{Scope, SessionRecord, SessionStore, StoreResult};
use serde_json::{Value, json};

const SECRET: &[u8] = b"test-secret-that-is-at-least-32-bytes-long";
const T0: u64 = 1_700_000_000_000;

/// A store whose expiry follows the same fake clock as the manager,
/// so sliding/cap arithmetic is exact.
struct TestStore {
    entries: Mutex<HashMap<String, SessionRecord>>,
    clock: Arc<Mutex<u64>>,
}

impl TestStore {
    fn new(clock: Arc<Mutex<u64>>) -> Arc<TestStore> {
        Arc::new(TestStore {
            entries: Mutex::new(HashMap::new()),
            clock,
        })
    }

    fn len(&self) -> usize {
        self.entries.lock().unwrap().len()
    }
}

impl SessionStore for TestStore {
    fn get(&self, id: &str) -> StoreResult<Option<SessionRecord>> {
        Ok(self.entries.lock().unwrap().get(id).cloned())
    }

    fn set(&self, id: &str, data: Value, ttl_seconds: Option<u64>) -> StoreResult<()> {
        let expires_at_ms = ttl_seconds.map(|ttl| *self.clock.lock().unwrap() + ttl * 1000);
        self.entries.lock().unwrap().insert(
            id.to_string(),
            SessionRecord {
                data,
                expires_at_ms,
            },
        );
        Ok(())
    }

    fn delete(&self, id: &str) -> StoreResult<()> {
        self.entries.lock().unwrap().remove(id);
        Ok(())
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }
}

struct Fixture {
    manager: Arc<SessionManager>,
    store: Arc<TestStore>,
    clock: Arc<Mutex<u64>>,
}

fn fixture(configure: impl FnOnce(&mut SessionConfig)) -> Fixture {
    let clock = Arc::new(Mutex::new(T0));
    let store = TestStore::new(clock.clone());
    let mut config = SessionConfig::new(SECRET.to_vec(), store.clone());
    let clock_for_manager = clock.clone();
    config.clock = Some(Arc::new(move || *clock_for_manager.lock().unwrap()));
    configure(&mut config);
    let manager = Arc::new(SessionManager::new(config).unwrap());
    Fixture {
        manager,
        store,
        clock,
    }
}

impl Fixture {
    fn advance_seconds(&self, seconds: u64) {
        *self.clock.lock().unwrap() += seconds * 1000;
    }

    fn request(&self, set_cookie: &str) -> Request {
        let pair = set_cookie.split(';').next().unwrap().trim().to_string();
        Request {
            method: Method::Get,
            path: "/".to_string(),
            query: String::new(),
            headers: vec![("cookie".to_string(), pair)],
            body: Vec::new(),
        }
    }
}

#[test]
fn sliding_renewal_keeps_id_and_csrf_and_extends_expiry() {
    let fx = fixture(|config| {
        config.ttl_seconds = Some(100);
        config.sliding_expiration = true;
    });
    let created = fx
        .manager
        .create_session(json!({ "userId": "u1" }))
        .unwrap();
    let req = fx.request(&created.set_cookie);

    fx.advance_seconds(49);
    let session = fx.manager.read_session(&req).unwrap().unwrap();
    assert!(session.set_cookies.is_empty(), "outside the renew window");

    fx.advance_seconds(1); // exactly half remains: renew
    let session = fx.manager.read_session(&req).unwrap().unwrap();
    assert_eq!(session.id, created.session.id);
    assert_eq!(session.expires_at_ms, Some(T0 + 150_000));
    assert_eq!(session.set_cookies.len(), 2);
    assert!(session.set_cookies[0].contains("Max-Age=100"));
    let csrf_value = session.set_cookies[1]
        .split(';')
        .next()
        .unwrap()
        .split_once('=')
        .unwrap()
        .1;
    assert_eq!(csrf_value, fx.manager.csrf_token(&session.id));

    // A second read at the same time does not renew again.
    let session = fx.manager.read_session(&req).unwrap().unwrap();
    assert!(session.set_cookies.is_empty());
}

#[test]
fn sliding_is_opt_in_and_expired_sessions_do_not_revive() {
    let fx = fixture(|config| {
        config.ttl_seconds = Some(100);
    });
    let created = fx.manager.create_session(json!({})).unwrap();
    let req = fx.request(&created.set_cookie);
    fx.advance_seconds(60);
    let session = fx.manager.read_session(&req).unwrap().unwrap();
    assert!(session.set_cookies.is_empty());
    assert_eq!(session.expires_at_ms, Some(T0 + 100_000));

    fx.advance_seconds(40); // exactly at expiry
    assert!(fx.manager.read_session(&req).unwrap().is_none());
    assert_eq!(fx.store.len(), 0, "expired entry is deleted");
    assert!(
        !fx.manager
            .update_session(&created.session.id, json!({}))
            .unwrap()
    );
    assert_eq!(fx.store.len(), 0, "update does not resurrect");
}

#[test]
fn sliding_declaration_errors() {
    let clock = Arc::new(Mutex::new(T0));
    let store = TestStore::new(clock);
    let build = |configure: &dyn Fn(&mut SessionConfig)| {
        let mut config = SessionConfig::new(SECRET.to_vec(), store.clone());
        configure(&mut config);
        SessionManager::new(config)
    };
    assert!(build(&|c| c.sliding_expiration = true).is_err());
    assert!(
        build(&|c| {
            c.ttl_seconds = Some(100);
            c.sliding_expiration = true;
            c.renew_within_seconds = Some(101);
        })
        .is_err()
    );
    assert!(
        build(&|c| {
            c.ttl_seconds = Some(100);
            c.renew_within_seconds = Some(10);
        })
        .is_err()
    );
    assert!(build(&|c| c.ttl_seconds = Some(0)).is_err());
    assert!(
        build(&|c| {
            c.ttl_seconds = Some(100);
            c.max_lifetime_seconds = Some(100);
        })
        .is_err()
    );
}

#[test]
fn absolute_cap_truncates_renewal_and_expires_on_time() {
    let fx = fixture(|config| {
        config.ttl_seconds = Some(100);
        config.sliding_expiration = true;
        config.max_lifetime_seconds = Some(150);
    });
    let created = fx
        .manager
        .create_session(json!({ "userId": "u1" }))
        .unwrap();
    assert!(
        created.session.id.ends_with(&format!(".{T0}")),
        "creation time is embedded: {}",
        created.session.id
    );
    let req = fx.request(&created.set_cookie);

    fx.advance_seconds(60);
    let session = fx.manager.read_session(&req).unwrap().unwrap();
    assert_eq!(session.expires_at_ms, Some(T0 + 150_000), "cap truncates");
    assert!(session.set_cookies[0].contains("Max-Age=90"));

    fx.advance_seconds(89);
    assert!(fx.manager.read_session(&req).unwrap().is_some());
    fx.advance_seconds(1); // exactly at the cap, store entry still live
    assert!(fx.manager.read_session(&req).unwrap().is_none());
    assert_eq!(fx.store.len(), 0);
    assert!(
        !fx.manager
            .update_session(&created.session.id, json!({}))
            .unwrap()
    );
}

#[test]
fn cap_without_ttl_and_id_without_creation_time() {
    let fx = fixture(|config| {
        config.max_lifetime_seconds = Some(150);
    });
    let created = fx.manager.create_session(json!({})).unwrap();
    assert!(created.set_cookie.contains("Max-Age=150"));
    let req = fx.request(&created.set_cookie);
    fx.advance_seconds(149);
    assert!(fx.manager.read_session(&req).unwrap().is_some());
    fx.advance_seconds(1);
    assert!(fx.manager.read_session(&req).unwrap().is_none());

    // A session issued without a cap (plain uuid id) is rejected and
    // deleted by a manager that declares one.
    let plain = fixture(|_| {});
    let created = plain.manager.create_session(json!({})).unwrap();
    fx.store.set(&created.session.id, json!({}), None).unwrap();
    let req = fx.request(&created.set_cookie);
    assert!(fx.manager.read_session(&req).unwrap().is_none());
    assert!(fx.store.get(&created.session.id).unwrap().is_none());
}

#[test]
fn rotation_issues_a_new_id_and_keeps_the_cap_origin() {
    let fx = fixture(|config| {
        config.ttl_seconds = Some(100);
        config.max_lifetime_seconds = Some(150);
    });
    let created = fx
        .manager
        .create_session(json!({ "userId": "u1" }))
        .unwrap();
    let req = fx.request(&created.set_cookie);
    fx.advance_seconds(30);
    let rotated = fx.manager.rotate_session(&req).unwrap().unwrap();
    assert_ne!(rotated.session.id, created.session.id);
    assert!(rotated.session.id.ends_with(&format!(".{T0}")));
    assert_eq!(rotated.session.data["userId"], json!("u1"));
    assert!(
        fx.manager.read_session(&req).unwrap().is_none(),
        "old id is dead"
    );
    let new_req = fx.request(&rotated.set_cookie);
    assert!(fx.manager.read_session(&new_req).unwrap().is_some());
    assert!(fx.manager.rotate_session(&req).unwrap().is_none());
}

#[test]
fn cap_and_expiry_boundaries_reject_read_and_update() {
    let fx = fixture(|config| {
        config.max_lifetime_seconds = Some(150);
    });
    let created = fx
        .manager
        .create_session(json!({ "userId": "u1" }))
        .unwrap();
    fx.store
        .set(&created.session.id, json!({ "userId": "u1" }), Some(10_000))
        .unwrap();
    let req = fx.request(&created.set_cookie);
    fx.advance_seconds(150);
    assert!(fx.manager.read_session(&req).unwrap().is_none());

    let fx = fixture(|config| {
        config.max_lifetime_seconds = Some(150);
    });
    let created = fx.manager.create_session(json!({})).unwrap();
    fx.store
        .set(&created.session.id, json!({}), Some(10_000))
        .unwrap();
    fx.advance_seconds(150);
    assert!(
        !fx.manager
            .update_session(&created.session.id, json!({}))
            .unwrap()
    );

    let fx = fixture(|config| {
        config.ttl_seconds = Some(100);
    });
    let created = fx.manager.create_session(json!({})).unwrap();
    fx.advance_seconds(100);
    assert!(
        !fx.manager
            .update_session(&created.session.id, json!({}))
            .unwrap()
    );
}

#[test]
fn sliding_renewal_window_and_noop_boundaries() {
    let fx = fixture(|config| {
        config.ttl_seconds = Some(100);
        config.sliding_expiration = true;
        config.renew_within_seconds = Some(10);
    });
    let created = fx.manager.create_session(json!({})).unwrap();
    let req = fx.request(&created.set_cookie);
    *fx.clock.lock().unwrap() = T0 + 89_995;
    let session = fx.manager.read_session(&req).unwrap().unwrap();
    assert!(session.set_cookies.is_empty());

    let fx = fixture(|config| {
        config.ttl_seconds = Some(100);
        config.sliding_expiration = true;
        config.renew_within_seconds = Some(100);
    });
    let created = fx.manager.create_session(json!({})).unwrap();
    let req = fx.request(&created.set_cookie);
    let session = fx.manager.read_session(&req).unwrap().unwrap();
    assert!(session.set_cookies.is_empty());
    assert_eq!(session.expires_at_ms, Some(T0 + 100_000));
}

#[test]
fn sliding_renewal_dedupe_keys_on_id_and_pre_renewal_expiry() {
    let fx = fixture(|config| {
        config.ttl_seconds = Some(100);
        config.sliding_expiration = true;
        config.renew_within_seconds = Some(100);
    });
    let created = fx
        .manager
        .create_session(json!({ "userId": "u1" }))
        .unwrap();
    let req = fx.request(&created.set_cookie);
    fx.advance_seconds(10);
    let session = fx.manager.read_session(&req).unwrap().unwrap();
    assert_eq!(session.set_cookies.len(), 2);
    assert_eq!(session.expires_at_ms, Some(T0 + 110_000));

    fx.advance_seconds(10);
    let session = fx.manager.read_session(&req).unwrap().unwrap();
    assert_eq!(session.set_cookies.len(), 2);
    assert_eq!(session.expires_at_ms, Some(T0 + 120_000));

    fx.store
        .set(&created.session.id, json!({ "userId": "u1" }), Some(80))
        .unwrap();
    let session = fx.manager.read_session(&req).unwrap().unwrap();
    assert!(session.set_cookies.is_empty());
    assert_eq!(session.expires_at_ms, Some(T0 + 120_000));
}

#[test]
fn session_declaration_boundaries() {
    let clock = Arc::new(Mutex::new(T0));
    let store = TestStore::new(clock);
    let build = |configure: &dyn Fn(&mut SessionConfig)| {
        let mut config = SessionConfig::new(SECRET.to_vec(), store.clone());
        configure(&mut config);
        SessionManager::new(config)
    };
    assert!(build(&|c| c.max_lifetime_seconds = Some(0)).is_err());
    assert!(build(&|c| c.max_lifetime_seconds = Some(1)).is_ok());
    let previous = |count: usize| {
        (0..count)
            .map(|i| vec![b'a' + i as u8; 32])
            .collect::<Vec<_>>()
    };
    assert!(build(&|c| c.previous_secrets = previous(MAX_PREVIOUS_SECRETS)).is_ok());
    assert!(build(&|c| c.previous_secrets = previous(MAX_PREVIOUS_SECRETS + 1)).is_err());
}
