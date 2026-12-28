use std::sync::{Arc, Mutex};

use kamski_auth::{
    PasswordHasher, PasswordHasherConfig, PasswordPolicy, PasswordResetConfirmConfig,
    PasswordResetRequestConfig, ResetAccount, ResetMail, normalize_email,
    password_reset_confirm_endpoint, password_reset_request_endpoint, static_site,
};
use kamski_backend::{Router, Site};
use kamski_core::{Method, Request, Response};
use kamski_stores::{
    Atomicity, ExpectedHash, MailOutboxStore, MemoryMailOutboxStore, MemoryPasswordStore,
    OutboxInsert, OutboxStatus, PasswordChangeStore, PasswordResetStore, RedeemOutcome, Scope,
    StoreResult,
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

/// Endpoint-logic tests run over the memory store behind a
/// transactional declaration (true inside this process); the
/// SQLite test below covers the real transactional store, and a
/// separate test proves the plain memory store is rejected.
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

struct Fixture {
    router: Router,
    outbox: MemoryMailOutboxStore,
    passwords: MemoryPasswordStore,
    lookups: Arc<Mutex<Vec<String>>>,
}

fn fixture(site: bool) -> Fixture {
    let outbox = MemoryMailOutboxStore::new();
    let passwords = MemoryPasswordStore::new(outbox.clone());
    let store = Arc::new(TransactionalMemory(passwords.clone()));
    let lookups = Arc::new(Mutex::new(Vec::new()));
    let lookups_in = lookups.clone();
    let site_resolver: kamski_auth::ResolveSite = if site {
        static_site(Site::parse("https://example.com").unwrap())
    } else {
        Arc::new(|_| None)
    };
    let mut request_config = PasswordResetRequestConfig::new(
        store.clone(),
        site_resolver,
        Arc::new(move |email, _input| {
            lookups_in.lock().unwrap().push(email.to_string());
            Ok((email == "maya@example.com").then(|| ResetAccount {
                user_id: "user-1".to_string(),
                recipient: "maya@example.com".to_string(),
            }))
        }),
        Arc::new(|_account, link| ResetMail::new("Reset", format!("Reset here: {link}"))),
    );
    request_config.after_issue = Some(Arc::new(|_| Ok(())));
    request_config.rate_limits = rate_limits();
    let mut router = Router::new();
    router
        .register(password_reset_request_endpoint(request_config).unwrap())
        .unwrap();
    let mut confirm_config = PasswordResetConfirmConfig::new(store, hasher());
    confirm_config.rate_limits = rate_limits();
    router
        .register(password_reset_confirm_endpoint(confirm_config).unwrap())
        .unwrap();
    Fixture {
        router,
        outbox,
        passwords,
        lookups,
    }
}

fn token_from_mail(fixture: &Fixture) -> String {
    let entries = fixture
        .outbox
        .list(Some(OutboxStatus::Pending), 10, 0)
        .unwrap();
    assert_eq!(entries.len(), 1);
    let body = &entries[0].message.body;
    body.split("token=").nth(1).unwrap().trim().to_string()
}

#[test]
fn reset_request_answers_uniformly_and_only_known_accounts_get_mail() {
    let fixture = fixture(true);
    for email in ["unknown@example.com", "not an email", ""] {
        let response = fixture.router.dispatch(&post(
            "/api/password-reset/request",
            json!({ "email": email }),
        ));
        assert_eq!(response.status, 200, "{email}");
        assert_eq!(body_json(&response), json!({ "ok": true }));
    }
    assert_eq!(
        fixture.outbox.list(None, 10, 0).unwrap().len(),
        0,
        "unknown accounts produce no mail"
    );

    let response = fixture.router.dispatch(&post(
        "/api/password-reset/request",
        json!({ "email": "  Maya@Example.COM " }),
    ));
    assert_eq!(response.status, 200);
    assert_eq!(body_json(&response), json!({ "ok": true }));
    assert_eq!(
        fixture.lookups.lock().unwrap().last().unwrap(),
        "maya@example.com",
        "lookup receives the normalized email"
    );
    let token = token_from_mail(&fixture);
    assert_eq!(token.len(), 43, "32 CSPRNG bytes, base64url");
    let entries = fixture.outbox.list(None, 10, 0).unwrap();
    assert!(
        entries[0]
            .message
            .body
            .contains("https://example.com/reset-password?token=")
    );
    assert_eq!(normalize_email(" A@B.COM "), "a@b.com");
}

#[test]
fn reset_request_without_site_refuses_before_lookup() {
    let fixture = fixture(false);
    let response = fixture.router.dispatch(&post(
        "/api/password-reset/request",
        json!({ "email": "maya@example.com" }),
    ));
    assert_eq!(response.status, 500);
    assert!(fixture.lookups.lock().unwrap().is_empty());
    assert_eq!(fixture.outbox.list(None, 10, 0).unwrap().len(), 0);
}

#[test]
fn reset_confirm_redeems_once_and_reports_epoch() {
    let fixture = fixture(true);
    fixture.passwords.seed_credential("user-1", "old-hash", 3);
    fixture.router.dispatch(&post(
        "/api/password-reset/request",
        json!({ "email": "maya@example.com" }),
    ));
    let token = token_from_mail(&fixture);

    // A policy-rejected password does not consume the token.
    let response = fixture.router.dispatch(&post(
        "/api/password-reset/confirm",
        json!({ "token": token, "password": "short" }),
    ));
    assert_eq!(response.status, 400);

    let response = fixture.router.dispatch(&post(
        "/api/password-reset/confirm",
        json!({ "token": token, "password": "new-password-1" }),
    ));
    assert_eq!(response.status, 200);
    assert_eq!(body_json(&response), json!({ "ok": true, "epoch": 4 }));
    let credential = fixture.passwords.credential("user-1").unwrap();
    assert!(hasher().verify("new-password-1", &credential.password_hash));
    assert_eq!(credential.epoch, 4);

    // Reuse and unknown tokens answer identically.
    for presented in [token.as_str(), "no-such-token"] {
        let response = fixture.router.dispatch(&post(
            "/api/password-reset/confirm",
            json!({ "token": presented, "password": "new-password-2" }),
        ));
        assert_eq!(response.status, 400);
        assert_eq!(body_json(&response), json!({ "error": "invalid_token" }));
    }
}

#[test]
fn reissue_invalidates_the_earlier_token() {
    let fixture = fixture(true);
    fixture.router.dispatch(&post(
        "/api/password-reset/request",
        json!({ "email": "maya@example.com" }),
    ));
    let first = token_from_mail(&fixture);
    fixture.router.dispatch(&post(
        "/api/password-reset/request",
        json!({ "email": "maya@example.com" }),
    ));
    let response = fixture.router.dispatch(&post(
        "/api/password-reset/confirm",
        json!({ "token": first, "password": "new-password-1" }),
    ));
    assert_eq!(response.status, 400);
    assert_eq!(body_json(&response), json!({ "error": "invalid_token" }));
}

#[test]
fn memory_store_and_missing_rate_limit_are_rejected() {
    let outbox = MemoryMailOutboxStore::new();
    let memory: Arc<dyn PasswordResetStore> = Arc::new(MemoryPasswordStore::new(outbox.clone()));
    let mut config = PasswordResetConfirmConfig::new(memory, hasher());
    config.rate_limits = rate_limits();
    let Err(error) = password_reset_confirm_endpoint(config) else {
        panic!("rejected")
    };
    assert!(error.0.contains("transactional"), "{error}");

    // No rate limit declared: mandatory on this endpoint, so the
    // declaration is refused rather than silently unlimited.
    let store = Arc::new(TransactionalMemory(MemoryPasswordStore::new(outbox)));
    let config = PasswordResetConfirmConfig::new(store, hasher());
    let Err(error) = password_reset_confirm_endpoint(config) else {
        panic!("rejected")
    };
    assert!(error.0.contains("no rate limit"), "{error}");
    assert!(
        error.0.contains("password_reset_confirm_rate_limit"),
        "{error}"
    );

    assert!(PasswordPolicy::new(0, 8).is_err());
    assert!(PasswordPolicy::new(9, 8).is_err());
}
