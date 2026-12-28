//! Password reset / change store contracts (A-14..A-16, A-18).
//!
//! Both contracts are transactional: issuing a reset token
//! invalidates the user's earlier tokens, records the new token
//! (hash only — the caller hashes the CSPRNG token, the store never
//! sees it), and inserts the mail into the outbox in one step;
//! redeeming claims the token, invalidates the user's other
//! tokens, writes the new password hash, and increments the
//! credential epoch in one step, so exactly one redemption wins.
//! Changing a password checks the expected hash, writes the new
//! hash, increments the epoch, and invalidates unused reset tokens
//! in one step. A store that cannot make these steps atomic
//! declares `Atomicity::SingleProcess` and is rejected where the
//! endpoint receives it (`require_atomicity`).
//!
//! The credential table is the app's; the declaration names its
//! table and columns (A-18).

use crate::clock::{Clock, SystemClock};
use crate::contract::{Atomicity, Scope, check_key, check_positive_ms, lock};
use crate::error::StoreResult;
use crate::mail_outbox::{MailMessage, check_message};
use crate::mail_outbox_memory::MemoryMailOutboxStore;
use kamski_core::DeclarationError;
use std::sync::{Arc, Mutex};

/// Declaration of the app-owned credential table.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CredentialTable {
    pub table: String,
    pub user_id_column: String,
    pub password_hash_column: String,
    pub epoch_column: String,
    /// Epoch a credential starts at before its first reset/change,
    /// used when a row is first materialized.
    pub initial_epoch: i64,
}

fn check_identifier(field: &str, value: &str) -> Result<(), DeclarationError> {
    let valid = !value.is_empty()
        && value.len() <= 63
        && value
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    if valid {
        return Ok(());
    }
    Err(DeclarationError(format!(
        "credential table: {field} {value:?} is not a plain SQL identifier; \
         declare a name of letters, digits, and underscores starting with a \
         letter or underscore (at most 63 characters) — identifiers are \
         interpolated into SQL, so nothing else is accepted"
    )))
}

impl CredentialTable {
    pub fn new(
        table: impl Into<String>,
        user_id_column: impl Into<String>,
        password_hash_column: impl Into<String>,
        epoch_column: impl Into<String>,
        initial_epoch: i64,
    ) -> Result<CredentialTable, DeclarationError> {
        let declaration = CredentialTable {
            table: table.into(),
            user_id_column: user_id_column.into(),
            password_hash_column: password_hash_column.into(),
            epoch_column: epoch_column.into(),
            initial_epoch,
        };
        declaration.validate()?;
        Ok(declaration)
    }

    pub fn validate(&self) -> Result<(), DeclarationError> {
        check_identifier("table", &self.table)?;
        check_identifier("user_id_column", &self.user_id_column)?;
        check_identifier("password_hash_column", &self.password_hash_column)?;
        check_identifier("epoch_column", &self.epoch_column)?;
        let columns = [
            &self.user_id_column,
            &self.password_hash_column,
            &self.epoch_column,
        ];
        for (i, a) in columns.iter().enumerate() {
            for b in &columns[i + 1..] {
                if a == b {
                    return Err(DeclarationError(format!(
                        "credential table: column {a:?} is declared for two \
                         roles; user id, password hash, and epoch need three \
                         distinct columns"
                    )));
                }
            }
        }
        Ok(())
    }
}

/// A credential row as the store reads it back.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Credential {
    pub user_id: String,
    pub password_hash: String,
    pub epoch: i64,
}

/// Mail to insert into the outbox in the same step as issuing a
/// reset token.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutboxInsert {
    pub idempotency_key: String,
    pub message: MailMessage,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RedeemOutcome {
    pub epoch: i64,
}

/// The password reset store contract. `atomicity` must be
/// `Transactional` for the reset endpoints to accept the store.
pub trait PasswordResetStore: Send + Sync {
    /// Invalidate the user's earlier tokens, record `token_hash`
    /// (SHA-256 of the token, hex or otherwise opaque to the store)
    /// expiring at `expires_at_ms`, and insert `mail` into the
    /// outbox — atomically. If the outbox key already exists the
    /// existing entry is kept (insert-if-absent).
    fn issue_replacing_previous_and_enqueueing_mail(
        &self,
        user_id: &str,
        token_hash: &str,
        expires_at_ms: u64,
        mail: OutboxInsert,
    ) -> StoreResult<()>;
    /// Claim the token, invalidate the user's other tokens, write
    /// `new_password_hash`, and increment the epoch — atomically.
    /// `None` for unknown, expired, superseded, or used tokens
    /// alike, so the endpoint answers one uniform error. A missing
    /// credential row is materialized at the declared initial
    /// epoch, then incremented.
    fn redeem_claiming_token_updating_password_and_epoch(
        &self,
        token_hash: &str,
        new_password_hash: &str,
    ) -> StoreResult<Option<RedeemOutcome>>;
    fn scope(&self) -> Scope;
    fn atomicity(&self) -> Atomicity;
}

/// What the change must still find stored (A-16).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ExpectedHash {
    /// The hash the current password verified against.
    Hash(String),
    /// No credential row exists yet; the change materializes it
    /// (first change for an account whose password lived elsewhere).
    NoRow,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ChangeOutcome {
    pub epoch: i64,
}

/// The password change store contract. `atomicity` must be
/// `Transactional` for the change endpoint to accept the store.
pub trait PasswordChangeStore: Send + Sync {
    /// Check `expected`, write `new_password_hash`, increment the
    /// epoch, and invalidate the user's unused reset tokens —
    /// atomically. `None` when the stored credential no longer
    /// matches `expected` (concurrent change), indistinguishable
    /// from a wrong current password at the endpoint.
    fn change_password_updating_epoch_and_invalidating_reset_tokens(
        &self,
        user_id: &str,
        expected: &ExpectedHash,
        new_password_hash: &str,
    ) -> StoreResult<Option<ChangeOutcome>>;
    fn scope(&self) -> Scope;
    fn atomicity(&self) -> Atomicity;
}

struct ResetToken {
    token_hash: String,
    user_id: String,
    expires_at_ms: u64,
}

#[derive(Default)]
struct PasswordState {
    credentials: Vec<Credential>,
    tokens: Vec<ResetToken>,
}

impl PasswordState {
    fn credential_mut(&mut self, user_id: &str, initial_epoch: i64) -> &mut Credential {
        if !self.credentials.iter().any(|c| c.user_id == user_id) {
            self.credentials.push(Credential {
                user_id: user_id.to_string(),
                password_hash: String::new(),
                epoch: initial_epoch,
            });
        }
        self.credentials
            .iter_mut()
            .find(|c| c.user_id == user_id)
            .expect("just inserted")
    }
}

/// In-memory reset+change store (process scope). It is atomic
/// inside the process but declares `SingleProcess`: the credential
/// table it would transact with is the app's, so the reset/change
/// endpoints reject it and it serves tests and single-process
/// development only (A-18). Mail goes into the shared
/// `MemoryMailOutboxStore` it is constructed with, so a relay over
/// that outbox delivers reset mail.
#[derive(Clone)]
pub struct MemoryPasswordStore {
    clock: Arc<dyn Clock>,
    initial_epoch: i64,
    outbox: MemoryMailOutboxStore,
    state: Arc<Mutex<PasswordState>>,
}

impl MemoryPasswordStore {
    pub fn new(outbox: MemoryMailOutboxStore) -> MemoryPasswordStore {
        MemoryPasswordStore::with_options(outbox, 0, Arc::new(SystemClock))
    }

    pub fn with_options(
        outbox: MemoryMailOutboxStore,
        initial_epoch: i64,
        clock: Arc<dyn Clock>,
    ) -> MemoryPasswordStore {
        MemoryPasswordStore {
            clock,
            initial_epoch,
            outbox,
            state: Arc::new(Mutex::new(PasswordState::default())),
        }
    }

    /// Seed or replace a credential row. The memory store owns its
    /// table, so tests and development seed accounts through here;
    /// a transactional store reads the app's table instead.
    pub fn seed_credential(&self, user_id: &str, password_hash: &str, epoch: i64) {
        let mut state = lock(&self.state);
        state.credentials.retain(|c| c.user_id != user_id);
        state.credentials.push(Credential {
            user_id: user_id.to_string(),
            password_hash: password_hash.to_string(),
            epoch,
        });
    }

    /// Inherent so dot-calls are unambiguous on a store that
    /// implements both password contracts.
    pub fn scope(&self) -> Scope {
        Scope::Process
    }

    pub fn atomicity(&self) -> Atomicity {
        Atomicity::SingleProcess
    }

    pub fn credential(&self, user_id: &str) -> Option<Credential> {
        lock(&self.state)
            .credentials
            .iter()
            .find(|c| c.user_id == user_id)
            .cloned()
    }
}

impl PasswordResetStore for MemoryPasswordStore {
    fn issue_replacing_previous_and_enqueueing_mail(
        &self,
        user_id: &str,
        token_hash: &str,
        expires_at_ms: u64,
        mail: OutboxInsert,
    ) -> StoreResult<()> {
        check_key("password reset store", "user_id", user_id)?;
        check_key("password reset store", "token_hash", token_hash)?;
        check_positive_ms("password reset store", "expires_at_ms", expires_at_ms)?;
        check_key(
            "password reset store",
            "mail.idempotency_key",
            &mail.idempotency_key,
        )?;
        check_message("password reset store", &mail.message)?;
        let now = self.clock.now_ms();
        let mut state = lock(&self.state);
        state.tokens.retain(|t| t.user_id != user_id);
        state.tokens.push(ResetToken {
            token_hash: token_hash.to_string(),
            user_id: user_id.to_string(),
            expires_at_ms,
        });
        // Same lock-step as the token write: the outbox insert
        // happens before either is visible to another caller
        // through this store. (Across processes it cannot be, which
        // is why this store declares SingleProcess.)
        lock(&self.outbox.state).insert_if_absent(&mail.idempotency_key, mail.message, now);
        Ok(())
    }

    fn redeem_claiming_token_updating_password_and_epoch(
        &self,
        token_hash: &str,
        new_password_hash: &str,
    ) -> StoreResult<Option<RedeemOutcome>> {
        check_key("password reset store", "token_hash", token_hash)?;
        check_key(
            "password reset store",
            "new_password_hash",
            new_password_hash,
        )?;
        let now = self.clock.now_ms();
        let mut state = lock(&self.state);
        let Some(pos) = state
            .tokens
            .iter()
            .position(|t| t.token_hash == token_hash && t.expires_at_ms > now)
        else {
            state
                .tokens
                .retain(|t| t.token_hash != token_hash || t.expires_at_ms > now);
            return Ok(None);
        };
        let user_id = state.tokens[pos].user_id.clone();
        state.tokens.retain(|t| t.user_id != user_id);
        let credential = state.credential_mut(&user_id, self.initial_epoch);
        credential.password_hash = new_password_hash.to_string();
        credential.epoch += 1;
        Ok(Some(RedeemOutcome {
            epoch: credential.epoch,
        }))
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }

    fn atomicity(&self) -> Atomicity {
        Atomicity::SingleProcess
    }
}

impl PasswordChangeStore for MemoryPasswordStore {
    fn change_password_updating_epoch_and_invalidating_reset_tokens(
        &self,
        user_id: &str,
        expected: &ExpectedHash,
        new_password_hash: &str,
    ) -> StoreResult<Option<ChangeOutcome>> {
        check_key("password change store", "user_id", user_id)?;
        if let ExpectedHash::Hash(hash) = expected {
            check_key("password change store", "expected hash", hash)?;
        }
        check_key(
            "password change store",
            "new_password_hash",
            new_password_hash,
        )?;
        let mut state = lock(&self.state);
        let existing = state
            .credentials
            .iter()
            .find(|c| c.user_id == user_id)
            .map(|c| c.password_hash.clone());
        let matches = match (expected, &existing) {
            (ExpectedHash::Hash(hash), Some(stored)) => hash == stored,
            (ExpectedHash::NoRow, None) => true,
            _ => false,
        };
        if !matches {
            return Ok(None);
        }
        state.tokens.retain(|t| t.user_id != user_id);
        let credential = state.credential_mut(user_id, self.initial_epoch);
        credential.password_hash = new_password_hash.to_string();
        credential.epoch += 1;
        Ok(Some(ChangeOutcome {
            epoch: credential.epoch,
        }))
    }

    fn scope(&self) -> Scope {
        Scope::Process
    }

    fn atomicity(&self) -> Atomicity {
        Atomicity::SingleProcess
    }
}
