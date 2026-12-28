use super::{SqliteStores, db_err, evict_claim_cap, immediate_tx, ms, unms};
use crate::contract::{Scope, check_key, check_positive_ms};
use crate::error::{StoreError, StoreResult};
use crate::idempotency::{
    ClaimOutcome, EndpointIdempotencyStore, IdempotencyRecord, IdempotencyState, StoredResponse,
    check_stored_response,
};
use rusqlite::{OptionalExtension, Transaction};

fn read_record(tx: &Transaction<'_>, key: &str) -> StoreResult<Option<IdempotencyRecord>> {
    let row = tx
        .query_row(
            "SELECT fingerprint, claim_id, state, status, headers, body,
                    expires_at_ms
             FROM kamski_idempotency WHERE key = ?1",
            [key],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<Vec<u8>>>(5)?,
                    row.get::<_, i64>(6)?,
                ))
            },
        )
        .optional()
        .map_err(|e| db_err("reading idempotency record", e))?;
    let Some((fingerprint, claim_id, state, status, headers, body, expires)) = row else {
        return Ok(None);
    };
    let corrupt = |why: &str| {
        StoreError::corrupt(format!(
            "idempotency store: record {key:?} in kamski_idempotency {why}; \
             delete the row to let the key be claimed again"
        ))
    };
    let (state, response) = match state.as_str() {
        "pending" => (IdempotencyState::Pending, None),
        "completed" => {
            let status = status
                .and_then(|s| u16::try_from(s).ok())
                .ok_or_else(|| corrupt("is completed but has no valid status"))?;
            let headers: Vec<(String, String)> = headers
                .as_deref()
                .and_then(|text| serde_json::from_str(text).ok())
                .ok_or_else(|| corrupt("is completed but its headers are unreadable"))?;
            let body = body.ok_or_else(|| corrupt("is completed but has no body"))?;
            (
                IdempotencyState::Completed,
                Some(StoredResponse {
                    status,
                    headers,
                    body,
                }),
            )
        }
        other => return Err(corrupt(&format!("has unknown state {other:?}"))),
    };
    Ok(Some(IdempotencyRecord {
        fingerprint,
        claim_id,
        state,
        response,
        expires_at_ms: unms(expires),
    }))
}

impl EndpointIdempotencyStore for SqliteStores {
    fn claim(
        &self,
        key: &str,
        fingerprint: &str,
        claim_id: &str,
        retain_pending_ms: u64,
    ) -> StoreResult<ClaimOutcome> {
        check_key("idempotency store", "key", key)?;
        check_key("idempotency store", "fingerprint", fingerprint)?;
        check_key("idempotency store", "claim_id", claim_id)?;
        check_positive_ms("idempotency store", "retain_pending_ms", retain_pending_ms)?;
        let now = self.now_ms();
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "claiming idempotency key")?;
        tx.execute(
            "DELETE FROM kamski_idempotency WHERE key = ?1 AND expires_at_ms <= ?2",
            rusqlite::params![key, ms(now)],
        )
        .map_err(|e| db_err("sweeping expired idempotency record", e))?;
        if let Some(existing) = read_record(&tx, key)? {
            tx.commit()
                .map_err(|e| db_err("claiming idempotency key", e))?;
            return Ok(ClaimOutcome::Duplicate(existing));
        }
        tx.execute(
            "INSERT INTO kamski_idempotency
                (key, fingerprint, claim_id, state, expires_at_ms)
             VALUES (?1, ?2, ?3, 'pending', ?4)",
            rusqlite::params![
                key,
                fingerprint,
                claim_id,
                ms(now.saturating_add(retain_pending_ms))
            ],
        )
        .map_err(|e| db_err("claiming idempotency key", e))?;
        evict_claim_cap(
            &tx,
            "kamski_idempotency",
            self.options.idempotency_max_entries,
            now,
        )?;
        tx.commit()
            .map_err(|e| db_err("claiming idempotency key", e))?;
        Ok(ClaimOutcome::Claimed)
    }

    fn complete(
        &self,
        key: &str,
        claim_id: &str,
        response: StoredResponse,
        retain_completed_ms: u64,
    ) -> StoreResult<bool> {
        check_key("idempotency store", "key", key)?;
        check_key("idempotency store", "claim_id", claim_id)?;
        check_stored_response("idempotency store", &response)?;
        let now = self.now_ms();
        let headers =
            serde_json::to_string(&response.headers).expect("header pairs always serialize");
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "completing idempotency claim")?;
        tx.execute(
            "DELETE FROM kamski_idempotency WHERE key = ?1 AND expires_at_ms <= ?2",
            rusqlite::params![key, ms(now)],
        )
        .map_err(|e| db_err("sweeping expired idempotency record", e))?;
        let changed = if retain_completed_ms == 0 {
            tx.execute(
                "DELETE FROM kamski_idempotency WHERE key = ?1 AND claim_id = ?2",
                rusqlite::params![key, claim_id],
            )
        } else {
            tx.execute(
                "UPDATE kamski_idempotency
                 SET state = 'completed', status = ?3, headers = ?4, body = ?5,
                     expires_at_ms = ?6
                 WHERE key = ?1 AND claim_id = ?2",
                rusqlite::params![
                    key,
                    claim_id,
                    i64::from(response.status),
                    headers,
                    response.body,
                    ms(now.saturating_add(retain_completed_ms))
                ],
            )
        }
        .map_err(|e| db_err("completing idempotency claim", e))?;
        tx.commit()
            .map_err(|e| db_err("completing idempotency claim", e))?;
        Ok(changed > 0)
    }

    fn release(&self, key: &str, claim_id: &str) -> StoreResult<bool> {
        check_key("idempotency store", "key", key)?;
        check_key("idempotency store", "claim_id", claim_id)?;
        let now = self.now_ms();
        let changed = self
            .conn()
            .execute(
                "DELETE FROM kamski_idempotency
                 WHERE key = ?1 AND claim_id = ?2 AND state = 'pending'
                   AND expires_at_ms > ?3",
                rusqlite::params![key, claim_id, ms(now)],
            )
            .map_err(|e| db_err("releasing idempotency claim", e))?;
        Ok(changed > 0)
    }

    fn peek(&self, key: &str) -> StoreResult<Option<IdempotencyRecord>> {
        check_key("idempotency store", "key", key)?;
        let now = self.now_ms();
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "reading idempotency record")?;
        tx.execute(
            "DELETE FROM kamski_idempotency WHERE key = ?1 AND expires_at_ms <= ?2",
            rusqlite::params![key, ms(now)],
        )
        .map_err(|e| db_err("sweeping expired idempotency record", e))?;
        let record = read_record(&tx, key)?;
        tx.commit()
            .map_err(|e| db_err("reading idempotency record", e))?;
        Ok(record)
    }

    fn scope(&self) -> Scope {
        self.scope
    }
}
