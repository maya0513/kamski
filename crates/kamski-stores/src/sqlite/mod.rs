//! SQLite implementation of every store contract (Q-03 ruling:
//! SQLite is in the core). One `SqliteStores` handle owns one
//! connection; the same handle implements all contracts, so the
//! mail outbox, reset tokens, and the app's credential table live
//! in one database and the transactional contracts are single
//! `BEGIN IMMEDIATE` transactions. The caller chooses the file
//! path: a file declares host scope, `:memory:` declares process
//! scope (S-01).
//!
//! Framework tables are `kamski_*`, created when absent. The
//! credential table is the app's, named by the `CredentialTable`
//! declaration; it is created when absent and its columns are
//! verified at open, so a mismatch fails at startup naming the
//! table and columns instead of at the first password change.

mod auth_state;
mod idempotency;
mod job_dedupe;
mod mail_outbox;
mod object;
mod page_cache;
mod password;
mod rate_limit;
mod session;

use crate::clock::{Clock, SystemClock};
use crate::contract::{Scope, lock};
use crate::error::{StoreError, StoreResult};
use crate::password::CredentialTable;
use rusqlite::{Connection, Transaction, TransactionBehavior};
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

/// Declarations for a `SqliteStores` handle.
#[derive(Clone, Debug)]
pub struct SqliteOptions {
    /// Required for the password reset/change contracts; without
    /// it those calls fail naming this declaration.
    pub credential_table: Option<CredentialTable>,
    pub idempotency_max_entries: Option<usize>,
    pub job_dedupe_max_entries: Option<usize>,
    pub object_max_bytes: Option<u64>,
    pub page_cache_max_bytes: u64,
    pub page_cache_max_tracked_tags: usize,
}

impl Default for SqliteOptions {
    fn default() -> Self {
        SqliteOptions {
            credential_table: None,
            idempotency_max_entries: None,
            job_dedupe_max_entries: None,
            object_max_bytes: None,
            page_cache_max_bytes: 64 * 1024 * 1024,
            page_cache_max_tracked_tags: 10_000,
        }
    }
}

pub struct SqliteStores {
    pub(crate) conn: Mutex<Connection>,
    pub(crate) scope: Scope,
    pub(crate) clock: Arc<dyn Clock>,
    pub(crate) options: SqliteOptions,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS kamski_sessions (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    expires_at_ms INTEGER
);
CREATE TABLE IF NOT EXISTS kamski_rate_events (
    bucket_key TEXT NOT NULL,
    event_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kamski_rate_events_key
    ON kamski_rate_events (bucket_key, event_ms);
CREATE TABLE IF NOT EXISTS kamski_idempotency (
    key TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    claim_id TEXT NOT NULL,
    state TEXT NOT NULL,
    status INTEGER,
    headers TEXT,
    body BLOB,
    expires_at_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kamski_job_dedupe (
    key TEXT PRIMARY KEY,
    fingerprint TEXT,
    claim_id TEXT NOT NULL,
    state TEXT NOT NULL,
    expires_at_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kamski_auth_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    expires_at_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kamski_mail_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    idempotency_key TEXT NOT NULL UNIQUE,
    recipient TEXT NOT NULL,
    subject TEXT NOT NULL,
    body TEXT,
    headers TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL,
    created_at_ms INTEGER NOT NULL,
    available_at_ms INTEGER NOT NULL,
    lease_holder TEXT,
    lease_until_ms INTEGER,
    last_error TEXT
);
CREATE INDEX IF NOT EXISTS kamski_mail_outbox_due
    ON kamski_mail_outbox (status, available_at_ms, id);
CREATE TABLE IF NOT EXISTS kamski_password_reset_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kamski_password_reset_tokens_user
    ON kamski_password_reset_tokens (user_id);
CREATE TABLE IF NOT EXISTS kamski_objects (
    key TEXT PRIMARY KEY,
    body BLOB NOT NULL,
    content_type TEXT,
    updated_at_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kamski_page_cache (
    key TEXT PRIMARY KEY,
    body BLOB NOT NULL,
    headers TEXT NOT NULL,
    tags TEXT NOT NULL,
    epoch INTEGER NOT NULL,
    stored_at_ms INTEGER NOT NULL,
    expires_at_ms INTEGER NOT NULL,
    size_bytes INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kamski_page_cache_tags (
    tag TEXT PRIMARY KEY,
    generation INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kamski_page_cache_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    epoch INTEGER NOT NULL
);
INSERT OR IGNORE INTO kamski_page_cache_meta (id, epoch) VALUES (1, 0);
";

impl SqliteStores {
    /// Open (creating when absent) the database file at `path`.
    /// Host scope. The parent directory must exist; placement is
    /// the caller's decision.
    pub fn open(path: impl AsRef<Path>, options: SqliteOptions) -> StoreResult<Self> {
        Self::open_with_clock(path, options, Arc::new(SystemClock))
    }

    pub fn open_with_clock(
        path: impl AsRef<Path>,
        options: SqliteOptions,
        clock: Arc<dyn Clock>,
    ) -> StoreResult<Self> {
        let path = path.as_ref();
        let conn = Connection::open(path).map_err(|e| {
            StoreError::unavailable(format!(
                "sqlite store: cannot open database file {}: {e}; check the \
                 path's parent directory exists and is writable",
                path.display()
            ))
        })?;
        Self::init(conn, Scope::Host, options, clock)
    }

    /// An in-memory database. Process scope: state dies with the
    /// handle and is invisible to other processes.
    pub fn open_in_memory(options: SqliteOptions) -> StoreResult<Self> {
        Self::open_in_memory_with_clock(options, Arc::new(SystemClock))
    }

    pub fn open_in_memory_with_clock(
        options: SqliteOptions,
        clock: Arc<dyn Clock>,
    ) -> StoreResult<Self> {
        let conn =
            Connection::open_in_memory().map_err(|e| db_err("opening in-memory database", e))?;
        Self::init(conn, Scope::Process, options, clock)
    }

    fn init(
        conn: Connection,
        scope: Scope,
        options: SqliteOptions,
        clock: Arc<dyn Clock>,
    ) -> StoreResult<Self> {
        if options.page_cache_max_bytes == 0 {
            return Err(StoreError::invalid_argument(
                "sqlite store: page_cache_max_bytes must be a positive \
                 integer, got 0; declare the byte budget the cache may hold",
            ));
        }
        if options.page_cache_max_tracked_tags == 0 {
            return Err(StoreError::invalid_argument(
                "sqlite store: page_cache_max_tracked_tags must be a positive \
                 integer, got 0; declare how many tag generations to track \
                 before an epoch reset",
            ));
        }
        if let Some(credential) = &options.credential_table {
            credential
                .validate()
                .map_err(|e| StoreError::invalid_argument(e.to_string()))?;
        }
        conn.execute_batch(
            "PRAGMA busy_timeout = 5000;
             PRAGMA foreign_keys = ON;",
        )
        .map_err(|e| db_err("configuring database", e))?;
        if scope == Scope::Host {
            // WAL lets readers proceed during the short write
            // transactions; atomicity is unchanged.
            conn.execute_batch("PRAGMA journal_mode = WAL;")
                .map_err(|e| db_err("enabling WAL journal", e))?;
        }
        conn.execute_batch(SCHEMA)
            .map_err(|e| db_err("creating kamski framework tables", e))?;
        if let Some(credential) = &options.credential_table {
            create_and_check_credential_table(&conn, credential)?;
        }
        Ok(SqliteStores {
            conn: Mutex::new(conn),
            scope,
            clock,
            options,
        })
    }

    pub fn scope(&self) -> Scope {
        self.scope
    }

    /// Inherent so dot-calls are unambiguous on a handle that
    /// implements several contracts with `atomicity()`.
    pub fn atomicity(&self) -> crate::contract::Atomicity {
        crate::contract::Atomicity::Transactional
    }

    pub(crate) fn now_ms(&self) -> u64 {
        self.clock.now_ms()
    }

    pub(crate) fn conn(&self) -> MutexGuard<'_, Connection> {
        lock(&self.conn)
    }

    pub(crate) fn credential_table(&self, store: &str) -> StoreResult<&CredentialTable> {
        self.options.credential_table.as_ref().ok_or_else(|| {
            StoreError::invalid_argument(format!(
                "{store}: no credential table is declared for this SQLite \
                 store; pass SqliteOptions.credential_table naming the app's \
                 credential table and its user id, password hash, and epoch \
                 columns"
            ))
        })
    }
}

fn create_and_check_credential_table(
    conn: &Connection,
    credential: &CredentialTable,
) -> StoreResult<()> {
    // Identifiers were validated as plain SQL identifiers.
    conn.execute_batch(&format!(
        "CREATE TABLE IF NOT EXISTS \"{}\" (
            \"{}\" TEXT PRIMARY KEY,
            \"{}\" TEXT NOT NULL,
            \"{}\" INTEGER NOT NULL
        );",
        credential.table,
        credential.user_id_column,
        credential.password_hash_column,
        credential.epoch_column,
    ))
    .map_err(|e| {
        db_err(
            &format!("creating credential table {:?}", credential.table),
            e,
        )
    })?;
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info(\"{}\")", credential.table))
        .map_err(|e| db_err("inspecting credential table", e))?;
    let columns: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| db_err("inspecting credential table", e))?
        .collect::<Result<_, _>>()
        .map_err(|e| db_err("inspecting credential table", e))?;
    for (role, column) in [
        ("user id", &credential.user_id_column),
        ("password hash", &credential.password_hash_column),
        ("epoch", &credential.epoch_column),
    ] {
        if !columns.contains(column) {
            return Err(StoreError::corrupt(format!(
                "sqlite store: credential table {:?} has columns {columns:?} \
                 but the declaration names {column:?} as the {role} column; \
                 fix the declaration to name the real columns or migrate the \
                 table",
                credential.table
            )));
        }
    }
    Ok(())
}

pub(crate) fn db_err(context: &str, error: rusqlite::Error) -> StoreError {
    StoreError::unavailable(format!(
        "sqlite store: {context} failed: {error}; the operation did not take \
         effect — check the database file is reachable and not locked by \
         another process, then retry"
    ))
}

/// Begin a write transaction. `IMMEDIATE` takes the write lock up
/// front, so a claim's check-and-write cannot interleave with
/// another process's claim.
pub(crate) fn immediate_tx<'c>(
    conn: &'c mut Connection,
    context: &str,
) -> StoreResult<Transaction<'c>> {
    conn.transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| db_err(context, e))
}

pub(crate) fn ms(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

pub(crate) fn unms(value: i64) -> u64 {
    u64::try_from(value).unwrap_or(0)
}

/// Evict claim-table rows over the cap: expired first, then
/// closest to expiry (S-04/S-05). Table name is a framework
/// constant, never caller input.
pub(crate) fn evict_claim_cap(
    tx: &Transaction<'_>,
    table: &str,
    max_entries: Option<usize>,
    now_ms: u64,
) -> StoreResult<()> {
    let Some(max) = max_entries else {
        return Ok(());
    };
    tx.execute(
        &format!("DELETE FROM {table} WHERE expires_at_ms <= ?1"),
        [ms(now_ms)],
    )
    .map_err(|e| db_err("sweeping expired claim records", e))?;
    let count: i64 = tx
        .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .map_err(|e| db_err("counting claim records", e))?;
    let excess = count - max as i64;
    if excess > 0 {
        tx.execute(
            &format!(
                "DELETE FROM {table} WHERE key IN (
                    SELECT key FROM {table}
                    ORDER BY expires_at_ms ASC, key ASC LIMIT ?1
                )"
            ),
            [excess],
        )
        .map_err(|e| db_err("evicting claim records over the cap", e))?;
    }
    Ok(())
}

impl std::fmt::Debug for SqliteStores {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SqliteStores")
            .field("scope", &self.scope)
            .finish_non_exhaustive()
    }
}
