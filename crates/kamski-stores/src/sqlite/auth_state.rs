use super::{SqliteStores, db_err, immediate_tx, ms};
use crate::auth_state::AuthStateStore;
use crate::contract::{Scope, check_key, check_positive_ms};
use crate::error::{StoreError, StoreResult};
use kamski_core::Value;
use rusqlite::OptionalExtension;

impl AuthStateStore for SqliteStores {
    fn put(&self, key: &str, value: Value, ttl_ms: u64) -> StoreResult<()> {
        check_key("auth state store", "key", key)?;
        check_positive_ms("auth state store", "ttl_ms", ttl_ms)?;
        let now = self.now_ms();
        let value = serde_json::to_string(&value).expect("a JSON value always serializes");
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "writing auth state")?;
        tx.execute(
            "DELETE FROM kamski_auth_state WHERE expires_at_ms <= ?1",
            [ms(now)],
        )
        .map_err(|e| db_err("sweeping expired auth state", e))?;
        tx.execute(
            "INSERT INTO kamski_auth_state (key, value, expires_at_ms)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = ?2, expires_at_ms = ?3",
            rusqlite::params![key, value, ms(now.saturating_add(ttl_ms))],
        )
        .map_err(|e| db_err("writing auth state", e))?;
        tx.commit().map_err(|e| db_err("writing auth state", e))
    }

    fn take(&self, key: &str) -> StoreResult<Option<Value>> {
        check_key("auth state store", "key", key)?;
        let now = self.now_ms();
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "taking auth state")?;
        // DELETE ... RETURNING makes the one-time take a single
        // atomic step: exactly one caller receives the value.
        let value = tx
            .query_row(
                "DELETE FROM kamski_auth_state
                 WHERE key = ?1 AND expires_at_ms > ?2
                 RETURNING value",
                rusqlite::params![key, ms(now)],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| db_err("taking auth state", e))?;
        tx.execute(
            "DELETE FROM kamski_auth_state WHERE key = ?1 AND expires_at_ms <= ?2",
            rusqlite::params![key, ms(now)],
        )
        .map_err(|e| db_err("dropping expired auth state", e))?;
        tx.commit().map_err(|e| db_err("taking auth state", e))?;
        match value {
            None => Ok(None),
            Some(text) => serde_json::from_str(&text).map(Some).map_err(|e| {
                StoreError::corrupt(format!(
                    "auth state store: entry {key:?} in kamski_auth_state is \
                     not valid JSON ({e}); the entry was consumed and removed"
                ))
            }),
        }
    }

    fn scope(&self) -> Scope {
        self.scope
    }
}
