use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use kamski_auth::{SessionConfig, SessionManager, VersionCheck};
use kamski_core::{Method, Request};
use kamski_stores::{Scope, SessionRecord, SessionStore, StoreResult};
use serde_json::{Value, json};

const SECRET: &[u8] = b"test-secret-that-is-at-least-32-bytes-long";
const SECRET2: &[u8] = b"rotated-secret-that-is-also-32-bytes-long!";
const T0: u64 = 1_700_000_000_000;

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
fn version_refresh_replaces_data_and_keeps_remaining_ttl() {
    let current = Arc::new(Mutex::new("2".to_string()));
    let current_for_check = current.clone();
    let fx = fixture(move |config| {
        config.ttl_seconds = Some(100);
        config.version = Some(
            VersionCheck::new(
                |data| data["epoch"].as_str().map(str::to_string),
                move |_| Some(current_for_check.lock().unwrap().clone()),
            )
            .with_refresh(|data| {
                let mut data = data.clone();
                data["epoch"] = json!("2");
                Some(data)
            }),
        );
    });
    let created = fx.manager.create_session(json!({ "epoch": "1" })).unwrap();
    let req = fx.request(&created.set_cookie);
    fx.advance_seconds(30);
    let session = fx.manager.read_session(&req).unwrap().unwrap();
    assert_eq!(session.data["epoch"], json!("2"));
    assert_eq!(session.expires_at_ms, Some(T0 + 100_000), "ttl preserved");
    assert_eq!(
        fx.store.get(&created.session.id).unwrap().unwrap().data["epoch"],
        json!("2")
    );
}

#[test]
fn version_stale_outcomes_delete_or_expire_lazily() {
    let make = |refresh: Option<fn(&Value) -> Option<Value>>| {
        fixture(move |config| {
            let check = VersionCheck::new(
                |data| data["epoch"].as_str().map(str::to_string),
                |_| Some("2".to_string()),
            );
            config.version = Some(match refresh {
                Some(refresh) => check.with_refresh(refresh),
                None => check,
            });
        })
    };

    // Refresh returns None: expired and deleted.
    let fx = make(Some(|_| None));
    let created = fx.manager.create_session(json!({ "epoch": "1" })).unwrap();
    assert!(
        fx.manager
            .read_session(&fx.request(&created.set_cookie))
            .unwrap()
            .is_none()
    );
    assert_eq!(fx.store.len(), 0);

    // Refresh still stale: deleted.
    let fx = make(Some(|data| Some(data.clone())));
    let created = fx.manager.create_session(json!({ "epoch": "1" })).unwrap();
    assert!(
        fx.manager
            .read_session(&fx.request(&created.set_cookie))
            .unwrap()
            .is_none()
    );
    assert_eq!(fx.store.len(), 0);

    // No refresh: this read passes, the next finds no session.
    let fx = make(None);
    let created = fx.manager.create_session(json!({ "epoch": "1" })).unwrap();
    let req = fx.request(&created.set_cookie);
    assert!(fx.manager.read_session(&req).unwrap().is_some());
    assert!(fx.manager.read_session(&req).unwrap().is_none());

    // Missing version field is stale, not current.
    let fx = make(None);
    let created = fx.manager.create_session(json!({})).unwrap();
    let req = fx.request(&created.set_cookie);
    assert!(fx.manager.read_session(&req).unwrap().is_some());
    assert!(fx.manager.read_session(&req).unwrap().is_none());
}

#[test]
fn secret_rotation_verifies_old_and_issues_new() {
    let clock = Arc::new(Mutex::new(T0));
    let store = TestStore::new(clock.clone());
    let build = |secret: &[u8], previous: Vec<Vec<u8>>| {
        let mut config = SessionConfig::new(secret.to_vec(), store.clone());
        let clock = clock.clone();
        config.clock = Some(Arc::new(move || *clock.lock().unwrap()));
        config.previous_secrets = previous;
        Arc::new(SessionManager::new(config).unwrap())
    };
    let old = build(SECRET, vec![]);
    let created = old.create_session(json!({ "userId": "u1" })).unwrap();
    let old_csrf = old.csrf_token(&created.session.id);

    let rotated = build(SECRET2, vec![SECRET.to_vec()]);
    let req = Request {
        method: Method::Get,
        path: "/".to_string(),
        query: String::new(),
        headers: vec![(
            "cookie".to_string(),
            created.set_cookie.split(';').next().unwrap().to_string(),
        )],
        body: Vec::new(),
    };
    assert!(rotated.read_session(&req).unwrap().is_some());
    assert!(rotated.verify_csrf_token(&created.session.id, &old_csrf));

    // New cookies are signed with the current secret only.
    let fresh = rotated.create_session(json!({})).unwrap();
    let fresh_req = Request {
        headers: vec![(
            "cookie".to_string(),
            fresh.set_cookie.split(';').next().unwrap().to_string(),
        )],
        ..req.clone()
    };
    assert!(old.read_session(&fresh_req).unwrap().is_none());

    // Without the previous secret the old cookie is invalid.
    let strict = build(SECRET2, vec![]);
    assert!(strict.read_session(&req).unwrap().is_none());
    assert!(!strict.verify_csrf_token(&created.session.id, &old_csrf));
}

#[test]
fn previous_secret_declaration_errors() {
    let clock = Arc::new(Mutex::new(T0));
    let store = TestStore::new(clock);
    let build = |previous: Vec<Vec<u8>>| {
        let mut config = SessionConfig::new(SECRET.to_vec(), store.clone());
        config.previous_secrets = previous;
        SessionManager::new(config)
    };
    assert!(build(vec![b"short".to_vec()]).is_err());
    assert!(build(vec![SECRET.to_vec()]).is_err());
    assert!(build(vec![SECRET2.to_vec(), SECRET2.to_vec()]).is_err());
    let many: Vec<Vec<u8>> = (0..5).map(|i| vec![b'a' + i; 32]).collect();
    assert!(build(many).is_err());
}

#[test]
fn host_prefix_names_and_declaration_errors() {
    let fx = fixture(|config| {
        config.host_prefix = true;
    });
    assert_eq!(fx.manager.session_cookie_name(), "__Host-kamski_session");
    assert_eq!(fx.manager.csrf_cookie_name(), "__Host-kamski_csrf");
    let created = fx.manager.create_session(json!({})).unwrap();
    assert!(created.set_cookie.starts_with("__Host-kamski_session="));
    assert!(created.set_cookie.contains("Secure"));
    assert!(
        fx.manager
            .read_session(&fx.request(&created.set_cookie))
            .unwrap()
            .is_some()
    );

    let clock = Arc::new(Mutex::new(T0));
    let store = TestStore::new(clock);
    let build = |configure: &dyn Fn(&mut SessionConfig)| {
        let mut config = SessionConfig::new(SECRET.to_vec(), store.clone());
        configure(&mut config);
        SessionManager::new(config)
    };
    assert!(
        build(&|c| {
            c.host_prefix = true;
            c.secure = false;
        })
        .is_err()
    );
    assert!(
        build(&|c| {
            c.host_prefix = true;
            c.cookie_name = "__Host-session".to_string();
        })
        .is_err()
    );
    assert!(
        build(&|c| {
            c.cookie_name = "__Host-session".to_string();
            c.secure = false;
        })
        .is_err()
    );
    assert!(
        build(&|c| {
            c.csrf_cookie_name = "__Secure-csrf".to_string();
            c.secure = false;
        })
        .is_err()
    );
    assert!(
        build(&|c| {
            c.host_prefix = true;
            c.cookie_name = "x".to_string();
            c.csrf_cookie_name = "__Host-x".to_string();
        })
        .is_err()
    );
    assert!(build(&|c| c.cookie_name = "bad(name)".to_string()).is_err());
    assert!(build(&|c| c.cookie_name = "__Host-session".to_string()).is_ok());
}

#[test]
fn injected_randomness_drives_session_ids() {
    let fx = fixture(|config| {
        config.random = Some(Arc::new(|bytes: &mut [u8]| bytes.fill(0xab)));
    });
    let created = fx.manager.create_session(json!({})).unwrap();
    assert!(created.session.id.starts_with("abababab-abab-4bab-"));
}

struct FailingStore;

impl SessionStore for FailingStore {
    fn get(&self, _id: &str) -> StoreResult<Option<SessionRecord>> {
        Err(kamski_stores::StoreError::unavailable("store is down"))
    }

    fn set(&self, _id: &str, _data: Value, _ttl: Option<u64>) -> StoreResult<()> {
        Err(kamski_stores::StoreError::unavailable("store is down"))
    }

    fn delete(&self, _id: &str) -> StoreResult<()> {
        Err(kamski_stores::StoreError::unavailable("store is down"))
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }
}

#[test]
fn store_failure_is_an_error_not_a_signed_out_session() {
    let manager = Arc::new(
        SessionManager::new(SessionConfig::new(SECRET.to_vec(), Arc::new(FailingStore))).unwrap(),
    );
    // No cookie is issued for a session that was not saved.
    assert!(manager.create_session(json!({})).is_err());
    assert!(manager.destroy_session_by_id("x").is_err());

    // The session requirement fails closed with 500, not 401. A
    // signed cookie is needed to reach the store; borrow one from a
    // working manager with the same secret.
    let working = fixture(|_| {});
    let created = working.manager.create_session(json!({})).unwrap();
    let req = working.request(&created.set_cookie);
    assert!(manager.read_session(&req).is_err());
    let requirement = kamski_auth::session_requirement(manager);
    let Err(response) =
        kamski_core::Requirement::resolve(&requirement, &req, &kamski_core::Prior::empty())
    else {
        panic!("store failure must reject the request");
    };
    assert_eq!(response.status, 500);
}

#[test]
fn version_refresh_does_not_resurrect_a_deleted_session() {
    // The refresh callback deletes the entry (as a concurrent
    // logout would) and returns fresh data; the read must still
    // find no session and save nothing.
    let clock = Arc::new(Mutex::new(T0));
    let store = TestStore::new(clock.clone());
    let store_for_refresh = store.clone();
    let id_slot: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let id_for_refresh = id_slot.clone();
    let mut config = SessionConfig::new(SECRET.to_vec(), store.clone());
    let clock_for_manager = clock.clone();
    config.clock = Some(Arc::new(move || *clock_for_manager.lock().unwrap()));
    config.version = Some(
        VersionCheck::new(
            |data| data["epoch"].as_str().map(str::to_string),
            |_| Some("2".to_string()),
        )
        .with_refresh(move |_| {
            if let Some(id) = id_for_refresh.lock().unwrap().as_deref() {
                store_for_refresh.delete(id).unwrap();
            }
            Some(json!({ "epoch": "2" }))
        }),
    );
    let manager = SessionManager::new(config).unwrap();
    let created = manager.create_session(json!({ "epoch": "1" })).unwrap();
    *id_slot.lock().unwrap() = Some(created.session.id.clone());
    let fx_req = Request {
        method: Method::Get,
        path: "/".to_string(),
        query: String::new(),
        headers: vec![(
            "cookie".to_string(),
            created.set_cookie.split(';').next().unwrap().to_string(),
        )],
        body: Vec::new(),
    };
    assert!(manager.read_session(&fx_req).unwrap().is_none());
    assert_eq!(store.len(), 0);
}
