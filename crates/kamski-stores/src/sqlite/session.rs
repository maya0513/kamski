use super::{SqliteStores, db_err, ms, unms};
use crate::contract::{Scope, check_key};
use crate::error::{StoreError, StoreResult};
use crate::session::{SessionRecord, SessionStore};
use kamski_core::Value;
use rusqlite::OptionalExtension;

impl SessionStore for SqliteStores {
    fn get(&self, id: &str) -> StoreResult<Option<SessionRecord>> {
        check_key("session store", "id", id)?;
        let now = self.now_ms();
        let conn = self.conn();
        let row = conn
            .query_row(
                "SELECT data, expires_at_ms FROM kamski_sessions WHERE id = ?1",
                [id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<i64>>(1)?)),
            )
            .optional()
            .map_err(|e| db_err("reading session", e))?;
        let Some((data, expires_at_ms)) = row else {
            return Ok(None);
        };
        if expires_at_ms.is_some_and(|e| unms(e) <= now) {
            conn.execute("DELETE FROM kamski_sessions WHERE id = ?1", [id])
                .map_err(|e| db_err("dropping expired session", e))?;
            return Ok(None);
        }
        let data: Value = serde_json::from_str(&data).map_err(|e| {
            StoreError::corrupt(format!(
                "session store: session {id:?} in kamski_sessions is not valid \
                 JSON ({e}); delete the row or restore it from backup — it is \
                 not treated as a signed-out session"
            ))
        })?;
        Ok(Some(SessionRecord {
            data,
            expires_at_ms: expires_at_ms.map(unms),
        }))
    }

    fn set(&self, id: &str, data: Value, ttl_seconds: Option<u64>) -> StoreResult<()> {
        check_key("session store", "id", id)?;
        let expires_at_ms =
            ttl_seconds.map(|ttl| self.now_ms().saturating_add(ttl.saturating_mul(1000)));
        let data = serde_json::to_string(&data).expect("a JSON value always serializes");
        self.conn()
            .execute(
                "INSERT INTO kamski_sessions (id, data, expires_at_ms)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET data = ?2, expires_at_ms = ?3",
                rusqlite::params![id, data, expires_at_ms.map(ms)],
            )
            .map_err(|e| db_err("writing session", e))?;
        Ok(())
    }

    fn delete(&self, id: &str) -> StoreResult<()> {
        check_key("session store", "id", id)?;
        self.conn()
            .execute("DELETE FROM kamski_sessions WHERE id = ?1", [id])
            .map_err(|e| db_err("deleting session", e))?;
        Ok(())
    }

    fn scope(&self) -> Scope {
        self.scope
    }

    fn update_if_present(
        &self,
        id: &str,
        data: Value,
        ttl_seconds: Option<u64>,
    ) -> StoreResult<bool> {
        check_key("session store", "id", id)?;
        let now = self.now_ms();
        let expires_at_ms = ttl_seconds.map(|ttl| now.saturating_add(ttl.saturating_mul(1000)));
        let data = serde_json::to_string(&data).expect("a JSON value always serializes");
        // One conditional UPDATE: a concurrent delete or expiry
        // wins, and the record is not resurrected (A-03).
        let changed = self
            .conn()
            .execute(
                "UPDATE kamski_sessions SET data = ?2, expires_at_ms = ?3
                 WHERE id = ?1 AND (expires_at_ms IS NULL OR expires_at_ms > ?4)",
                rusqlite::params![id, data, expires_at_ms.map(ms), ms(now)],
            )
            .map_err(|e| db_err("updating session", e))?;
        Ok(changed > 0)
    }
}
