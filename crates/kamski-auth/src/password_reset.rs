//! Password reset endpoints (spec A-14/A-15): a request endpoint
//! that answers uniformly whether the account exists, and a confirm
//! endpoint that redeems the token exactly once. The store contract
//! makes issuance (invalidate earlier tokens + record the new token
//! hash + enqueue the mail) and redemption (claim + invalidate +
//! write hash + increment epoch) single transactional steps; a
//! store that cannot declare `transactional` is rejected here.

use std::sync::Arc;

use kamski_backend::{Endpoint, HandlerResult, Input, RateLimit, Site, StoreScopeDeclaration};
use kamski_core::DeclarationError;
use kamski_stores::{
    Atomicity, MailMessage, OutboxInsert, PasswordResetStore, Scope, check_scope, require_atomicity,
};
use serde_json::{Value, json};

use crate::endpoint_common::{
    PasswordPolicy, b64url_encode, body_str, check_endpoint_path, error_result, error_schema,
    internal_error, object_schema, ok_epoch_schema, ok_result, ok_schema, percent_encode,
    random_bytes, require_rate_limits, sha256_hex, string_schema,
};
use crate::password::PasswordHasher;
use crate::util::{Clock, RandomSource, system_now_ms};

/// What the app answers for a known account. The framework owns
/// the token and the link; the app owns the user model and the
/// mail copy.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResetAccount {
    pub user_id: String,
    pub recipient: String,
}

/// The mail copy for one reset link.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResetMail {
    pub subject: String,
    pub body: String,
    pub headers: Vec<(String, String)>,
}

impl ResetMail {
    pub fn new(subject: impl Into<String>, body: impl Into<String>) -> ResetMail {
        ResetMail {
            subject: subject.into(),
            body: body.into(),
            headers: Vec::new(),
        }
    }
}

/// Find the account for a normalized email (`None`: unknown).
pub type FindResetAccount =
    Arc<dyn Fn(&str, &Input) -> Result<Option<ResetAccount>, String> + Send + Sync>;
/// Build the mail copy from the account and the reset link.
pub type ResetMailCopy = Arc<dyn Fn(&ResetAccount, &str) -> ResetMail + Send + Sync>;
/// Resolve the declared site for this request. `None` refuses every
/// request before the account lookup: a reset link is never built
/// from the request `Host` header (A-14).
pub type ResolveSite = Arc<dyn Fn(&Input) -> Option<Site> + Send + Sync>;
/// Runs after a token was issued and its mail enqueued (for example
/// to enqueue a delivery job). Its failure is reported as a 500,
/// but the issued mail stays in the outbox (A-14).
pub type AfterResetIssue = Arc<dyn Fn(&ResetAccount) -> Result<(), String> + Send + Sync>;

/// A site resolver that always answers the declared site.
pub fn static_site(site: Site) -> ResolveSite {
    Arc::new(move |_| Some(site.clone()))
}

pub struct PasswordResetRequestConfig {
    pub path: String,
    pub store: Arc<dyn PasswordResetStore>,
    /// Scope the declaration expects the store to live at, checked
    /// with `check_scope` when given.
    pub expected_scope: Option<Scope>,
    pub site: ResolveSite,
    /// Page the reset link points at; the token rides as `?token=`.
    pub reset_path: String,
    pub ttl_ms: u64,
    pub find_account: FindResetAccount,
    pub mail: ResetMailCopy,
    pub after_issue: Option<AfterResetIssue>,
    /// Mandatory (spec A-14). `password_reset_request_rate_limit(store)`
    /// is the recommended default: requests per normalized email.
    pub rate_limits: Vec<RateLimit>,
    pub clock: Option<Clock>,
    pub random: Option<RandomSource>,
}

impl PasswordResetRequestConfig {
    pub fn new(
        store: Arc<dyn PasswordResetStore>,
        site: ResolveSite,
        find_account: FindResetAccount,
        mail: ResetMailCopy,
    ) -> PasswordResetRequestConfig {
        PasswordResetRequestConfig {
            path: "/api/password-reset/request".to_string(),
            store,
            expected_scope: None,
            site,
            reset_path: "/reset-password".to_string(),
            ttl_ms: 30 * 60 * 1000,
            find_account,
            mail,
            after_issue: None,
            rate_limits: Vec::new(),
            clock: None,
            random: None,
        }
    }
}

/// Normalize an email for lookup and rate-limit keying: trim and
/// lowercase. Deliberately no format validation here — a malformed
/// address must answer exactly like an unknown one (A-14), so the
/// input schema is a bounded string, not an email schema.
pub fn normalize_email(email: &str) -> String {
    email.trim().to_lowercase()
}

/// `POST <path>` with `{ email }`, answering `{ ok: true }` for
/// known, unknown, and malformed emails alike; only a known account
/// produces mail. Issuance invalidates the account's earlier
/// tokens and enqueues the mail in the store's one transaction.
pub fn password_reset_request_endpoint(
    config: PasswordResetRequestConfig,
) -> Result<Endpoint, DeclarationError> {
    let label = "password reset request endpoint";
    check_endpoint_path(label, &config.path)?;
    check_endpoint_path(label, &config.reset_path)?;
    require_rate_limits(
        label,
        &config.rate_limits,
        "password_reset_request_rate_limit(store)",
    )?;
    require_atomicity(label, Atomicity::Transactional, config.store.atomicity())?;
    if let Some(scope) = config.expected_scope {
        check_scope(label, scope, config.store.scope())?;
    }
    if config.ttl_ms == 0 {
        return Err(DeclarationError(
            "password reset request endpoint ttl_ms is 0; declare a positive \
             token lifetime, for example 30 minutes"
                .to_string(),
        ));
    }
    let PasswordResetRequestConfig {
        path,
        store,
        site,
        reset_path,
        ttl_ms,
        find_account,
        mail,
        after_issue,
        rate_limits,
        clock,
        random,
        ..
    } = config;
    let store_scope = store.scope();
    Endpoint::builder()
        .method("POST")
        .path(&path)
        .public()
        // A bounded string, not an email schema: malformed and
        // unknown addresses must be indistinguishable (A-14).
        .body(object_schema(vec![(
            "email",
            string_schema(None, Some(320)),
        )]))
        .output(ok_schema())
        .error(500, error_schema())
        .rate_limits(rate_limits)
        .store_scopes(vec![StoreScopeDeclaration::endpoint(
            "password-reset",
            store_scope,
        )])
        .build(move |input, _resolved| {
            // No site: refuse before the account lookup, so the
            // answer cannot leak whether the account exists and no
            // link is ever derived from Host.
            let Some(site) = site(input) else {
                return internal_error();
            };
            let email = normalize_email(body_str(&input.body, "email").unwrap_or(""));
            let account = match find_account(&email, input) {
                Ok(Some(account)) => account,
                Ok(None) => return ok_result(),
                Err(_) => return internal_error(),
            };
            let token = b64url_encode(&random_bytes(&random, 32));
            let link = match site
                .absolute_url(&format!("{reset_path}?token={}", percent_encode(&token)))
            {
                Ok(link) => link,
                Err(_) => return internal_error(),
            };
            let copy = mail(&account, &link);
            let message = MailMessage {
                to: account.recipient.clone(),
                subject: copy.subject,
                body: copy.body,
                headers: copy.headers,
            };
            let now = clock
                .as_ref()
                .map(|clock| clock())
                .unwrap_or_else(system_now_ms);
            let issued = store.issue_replacing_previous_and_enqueueing_mail(
                &account.user_id,
                &sha256_hex(token.as_bytes()),
                now.saturating_add(ttl_ms),
                OutboxInsert {
                    // One key per issued token: a re-issue replaces
                    // the token, and its mail is a new entry.
                    idempotency_key: format!("password-reset:{}", sha256_hex(token.as_bytes())),
                    message,
                },
            );
            if issued.is_err() {
                return internal_error();
            }
            if let Some(after_issue) = &after_issue
                && after_issue(&account).is_err()
            {
                // The mail is already enqueued and stays; only the
                // response reports the hook failure (A-14).
                return internal_error();
            }
            ok_result()
        })
}

pub struct PasswordResetConfirmConfig {
    pub path: String,
    pub store: Arc<dyn PasswordResetStore>,
    pub expected_scope: Option<Scope>,
    pub hasher: Arc<PasswordHasher>,
    pub password_policy: PasswordPolicy,
    /// Mandatory (spec A-14). `password_reset_request_rate_limit(store)`
    /// is the recommended default: requests per normalized email.
    pub rate_limits: Vec<RateLimit>,
}

impl PasswordResetConfirmConfig {
    pub fn new(
        store: Arc<dyn PasswordResetStore>,
        hasher: Arc<PasswordHasher>,
    ) -> PasswordResetConfirmConfig {
        PasswordResetConfirmConfig {
            path: "/api/password-reset/confirm".to_string(),
            store,
            expected_scope: None,
            hasher,
            password_policy: PasswordPolicy::default(),
            rate_limits: Vec::new(),
        }
    }
}

/// `POST <path>` with `{ token, password }`. Unknown, expired,
/// superseded, and used tokens answer one uniform
/// `400 { error: "invalid_token" }`; the password policy is in the
/// input schema, so a rejected password does not consume the token.
/// Success answers `{ ok: true, epoch }` — the epoch increment is
/// what signs out existing sessions (via the version check).
pub fn password_reset_confirm_endpoint(
    config: PasswordResetConfirmConfig,
) -> Result<Endpoint, DeclarationError> {
    let label = "password reset confirm endpoint";
    check_endpoint_path(label, &config.path)?;
    require_rate_limits(
        label,
        &config.rate_limits,
        "password_reset_confirm_rate_limit(store, on_missing_ip)",
    )?;
    require_atomicity(label, Atomicity::Transactional, config.store.atomicity())?;
    if let Some(scope) = config.expected_scope {
        check_scope(label, scope, config.store.scope())?;
    }
    let PasswordResetConfirmConfig {
        path,
        store,
        hasher,
        password_policy,
        rate_limits,
        ..
    } = config;
    let store_scope = store.scope();
    Endpoint::builder()
        .method("POST")
        .path(&path)
        .public()
        .body(object_schema(vec![
            ("token", string_schema(Some(1), Some(512))),
            ("password", password_policy.schema()),
        ]))
        .output(ok_epoch_schema())
        .errors(vec![(400, error_schema()), (500, error_schema())])
        .rate_limits(rate_limits)
        .store_scopes(vec![StoreScopeDeclaration::endpoint(
            "password-reset",
            store_scope,
        )])
        .build(move |input, _resolved| {
            let token = body_str(&input.body, "token").unwrap_or("");
            let password = body_str(&input.body, "password").unwrap_or("");
            // Hash before redeeming so the store transaction only
            // ever carries the finished hash.
            let new_hash = hasher.hash(password);
            match store.redeem_claiming_token_updating_password_and_epoch(
                &sha256_hex(token.as_bytes()),
                &new_hash,
            ) {
                Ok(Some(outcome)) => {
                    HandlerResult::value(json!({ "ok": true, "epoch": outcome.epoch }))
                }
                Ok(None) => error_result(400, "invalid_token"),
                Err(_) => internal_error(),
            }
        })
}

/// The value the confirm endpoint's body takes; named for tests and
/// generated clients.
pub fn reset_confirm_body(token: &str, password: &str) -> Value {
    json!({ "token": token, "password": password })
}
