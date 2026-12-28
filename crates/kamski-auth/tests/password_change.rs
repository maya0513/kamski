use std::sync::Arc;

use kamski_auth::{
    OriginCheck, PasswordChangeConfig, PasswordHasher, PasswordHasherConfig,
    PasswordResetConfirmConfig, PasswordResetRequestConfig, ResetAccount, ResetMail, SessionConfig,
    SessionManager, password_change_endpoint, password_reset_confirm_endpoint,
    password_reset_request_endpoint, static_site,
};
use kamski_backend::{Router, Site};
use kamski_core::{Method, Request, Response};
use kamski_stores::{
    Atomicity, CredentialTable, ExpectedHash, MailOutboxStore, MemoryMailOutboxStore,
    MemoryPasswordStore, MemorySessionStore, OutboxInsert, PasswordChangeStore, PasswordResetStore,
    RedeemOutcome, Scope, SqliteOptions, SqliteStores, StoreResult,
};
use serde_json::{Value, json};

/// A permissive declared limit: these tests exercise endpoint
/// logic, and the mandatory declaration must not throttle them.
fn rate_limits() -> Vec<kamski_backend::RateLimit> {
    vec![kamski_backend::RateLimit::new(
        1000,
        3600,
        Arc::new(kamski_stores::MemoryRateLimitStore::new()),
    )]
}

fn hasher() -> Arc<PasswordHasher> {
    let config = PasswordHasherConfig {
        iterations: 100,
        ..Default::default()
    };
    Arc::new(PasswordHasher::new(config).unwrap())
}

struct TransactionalMemory(MemoryPasswordStore);

impl PasswordResetStore for TransactionalMemory {
    fn issue_replacing_previous_and_enqueueing_mail(
        &self,
        user_id: &str,
        token_hash: &str,
        expires_at_ms: u64,
        mail: OutboxInsert,
    ) -> StoreResult<()> {
        self.0.issue_replacing_previous_and_enqueueing_mail(
            user_id,
            token_hash,
            expires_at_ms,
            mail,
        )
    }
    fn redeem_claiming_token_updating_password_and_epoch(
        &self,
        token_hash: &str,
        new_password_hash: &str,
    ) -> StoreResult<Option<RedeemOutcome>> {
        self.0
            .redeem_claiming_token_updating_password_and_epoch(token_hash, new_password_hash)
    }
    fn scope(&self) -> Scope {
        Scope::Process
    }
    fn atomicity(&self) -> Atomicity {
        Atomicity::Transactional
    }
}

impl PasswordChangeStore for TransactionalMemory {
    fn change_password_updating_epoch_and_invalidating_reset_tokens(
        &self,
        user_id: &str,
        expected: &ExpectedHash,
        new_password_hash: &str,
    ) -> StoreResult<Option<kamski_stores::ChangeOutcome>> {
        self.0
            .change_password_updating_epoch_and_invalidating_reset_tokens(
                user_id,
                expected,
                new_password_hash,
            )
    }
    fn scope(&self) -> Scope {
        Scope::Process
    }
    fn atomicity(&self) -> Atomicity {
        Atomicity::Transactional
    }
}

fn post(path: &str, body: Value) -> Request {
    Request::new(
        Method::Post,
        path,
        "",
        vec![("content-type".into(), "application/json".into())],
        serde_json::to_vec(&body).unwrap(),
    )
}

fn body_json(response: &Response) -> Value {
    serde_json::from_slice(&response.body).unwrap()
}

fn session_manager() -> Arc<SessionManager> {
    let mut config = SessionConfig::new(vec![7u8; 32], Arc::new(MemorySessionStore::new()));
    config.secure = false;
    config.origin_check = OriginCheck::Disabled;
    Arc::new(SessionManager::new(config).unwrap())
}

#[test]
fn password_change_uniform_failure_and_epoch() {
    let outbox = MemoryMailOutboxStore::new();
    let passwords = MemoryPasswordStore::new(outbox);
    let hasher = hasher();
    passwords.seed_credential("user-1", &hasher.hash("current-password"), 2);
    let store = Arc::new(TransactionalMemory(passwords.clone()));
    let manager = session_manager();
    let created = manager
        .create_session(json!({ "userId": "user-1", "version": 2 }))
        .unwrap();
    let cookie = created.set_cookie.split(';').next().unwrap().to_string();
    let csrf = manager.csrf_token(&created.session.id);

    let verify_hasher = hasher.clone();
    let verify_passwords = passwords.clone();
    let mut config = PasswordChangeConfig::new(
        manager.clone(),
        store,
        hasher.clone(),
        Arc::new(|session| {
            session
                .data
                .get("userId")
                .and_then(Value::as_str)
                .map(str::to_string)
        }),
        Arc::new(move |user_id, current| {
            let credential = verify_passwords.credential(user_id);
            Ok(match credential {
                Some(credential) if verify_hasher.verify(current, &credential.password_hash) => {
                    Some(ExpectedHash::Hash(credential.password_hash))
                }
                _ => None,
            })
        }),
    );
    config.rate_limits = rate_limits();
    // on_changed moves the current session to the new epoch.
    let update_manager = manager.clone();
    config.on_changed = Some(Arc::new(move |changed, session| {
        update_manager
            .update_session(
                &session.id,
                json!({ "userId": changed.user_id, "version": changed.epoch }),
            )
            .map(|_| ())
            .map_err(|error| error.to_string())
    }));
    let mut router = Router::new();
    router
        .register(password_change_endpoint(config).unwrap())
        .unwrap();

    let change = |current: &str, new: &str| {
        let mut request = post(
            "/api/password-change",
            json!({ "currentPassword": current, "newPassword": new }),
        );
        request.headers.push(("cookie".into(), cookie.clone()));
        request.headers.push(("x-csrf-token".into(), csrf.clone()));
        router.dispatch(&request)
    };

    // No session: 401 from the requirement, before the handler.
    let response = router.dispatch(&post(
        "/api/password-change",
        json!({ "currentPassword": "x", "newPassword": "new-password-1" }),
    ));
    assert_eq!(response.status, 401);

    let response = change("wrong-password", "new-password-1");
    assert_eq!(response.status, 400);
    assert_eq!(
        body_json(&response),
        json!({ "error": "invalid_current_password" })
    );

    let response = change("current-password", "new-password-1");
    assert_eq!(response.status, 200);
    assert_eq!(body_json(&response), json!({ "ok": true, "epoch": 3 }));
    let credential = passwords.credential("user-1").unwrap();
    assert!(hasher.verify("new-password-1", &credential.password_hash));
}

#[test]
fn sqlite_store_runs_the_reset_flow_transactionally() {
    let options = SqliteOptions {
        credential_table: Some(
            CredentialTable::new("credentials", "user_id", "password_hash", "epoch", 0).unwrap(),
        ),
        ..SqliteOptions::default()
    };
    let stores = Arc::new(SqliteStores::open_in_memory(options).unwrap());
    let reset_store: Arc<dyn PasswordResetStore> = stores.clone();
    let mut router = Router::new();
    router
        .register(
            password_reset_request_endpoint({
                let mut config = PasswordResetRequestConfig::new(
                    reset_store.clone(),
                    static_site(Site::parse("https://example.com").unwrap()),
                    Arc::new(|email, _| {
                        Ok((email == "maya@example.com").then(|| ResetAccount {
                            user_id: "user-1".to_string(),
                            recipient: "maya@example.com".to_string(),
                        }))
                    }),
                    Arc::new(|_, link| ResetMail::new("Reset", link.to_string())),
                );
                config.rate_limits = rate_limits();
                config
            })
            .unwrap(),
        )
        .unwrap();
    router
        .register(
            password_reset_confirm_endpoint({
                let mut config = PasswordResetConfirmConfig::new(reset_store, hasher());
                config.rate_limits = rate_limits();
                config
            })
            .unwrap(),
        )
        .unwrap();
    let response = router.dispatch(&post(
        "/api/password-reset/request",
        json!({ "email": "maya@example.com" }),
    ));
    assert_eq!(response.status, 200);
    let entries = stores.list(None, 10, 0).unwrap();
    assert_eq!(entries.len(), 1);
    let token = entries[0]
        .message
        .body
        .split("token=")
        .nth(1)
        .unwrap()
        .to_string();
    let response = router.dispatch(&post(
        "/api/password-reset/confirm",
        json!({ "token": token, "password": "new-password-1" }),
    ));
    assert_eq!(response.status, 200);
    assert_eq!(body_json(&response), json!({ "ok": true, "epoch": 1 }));
}
