use super::{SqliteStores, db_err, evict_claim_cap, immediate_tx, ms, unms};
use crate::contract::{Scope, check_key, check_positive_ms};
use crate::error::{StoreError, StoreResult};
use crate::job_dedupe::{JobClaimOutcome, JobDedupeRecord, JobDedupeState, JobDedupeStore};
use rusqlite::{OptionalExtension, Transaction};

fn read_record(tx: &Transaction<'_>, key: &str) -> StoreResult<Option<JobDedupeRecord>> {
    let row = tx
        .query_row(
            "SELECT fingerprint, claim_id, state, expires_at_ms
             FROM kamski_job_dedupe WHERE key = ?1",
            [key],
            |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)?,
                ))
            },
        )
        .optional()
        .map_err(|e| db_err("reading job dedupe record", e))?;
    let Some((fingerprint, claim_id, state, expires)) = row else {
        return Ok(None);
    };
    let state = match state.as_str() {
        "pending" => JobDedupeState::Pending,
        "completed" => JobDedupeState::Completed,
        other => {
            return Err(StoreError::corrupt(format!(
                "job dedupe store: record {key:?} in kamski_job_dedupe has \
                 unknown state {other:?}; delete the row to let the key be \
                 claimed again"
            )));
        }
    };
    Ok(Some(JobDedupeRecord {
        fingerprint,
        claim_id,
        state,
        expires_at_ms: unms(expires),
    }))
}

impl JobDedupeStore for SqliteStores {
    fn claim(
        &self,
        key: &str,
        fingerprint: Option<&str>,
        claim_id: &str,
        retain_pending_ms: u64,
    ) -> StoreResult<JobClaimOutcome> {
        check_key("job dedupe store", "key", key)?;
        if let Some(fingerprint) = fingerprint {
            check_key("job dedupe store", "fingerprint", fingerprint)?;
        }
        check_key("job dedupe store", "claim_id", claim_id)?;
        check_positive_ms("job dedupe store", "retain_pending_ms", retain_pending_ms)?;
        let now = self.now_ms();
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "claiming job dedupe key")?;
        tx.execute(
            "DELETE FROM kamski_job_dedupe WHERE key = ?1 AND expires_at_ms <= ?2",
            rusqlite::params![key, ms(now)],
        )
        .map_err(|e| db_err("sweeping expired job dedupe record", e))?;
        if let Some(existing) = read_record(&tx, key)? {
            tx.commit()
                .map_err(|e| db_err("claiming job dedupe key", e))?;
            return Ok(JobClaimOutcome::Duplicate(existing));
        }
        tx.execute(
            "INSERT INTO kamski_job_dedupe
                (key, fingerprint, claim_id, state, expires_at_ms)
             VALUES (?1, ?2, ?3, 'pending', ?4)",
            rusqlite::params![
                key,
                fingerprint,
                claim_id,
                ms(now.saturating_add(retain_pending_ms))
            ],
        )
        .map_err(|e| db_err("claiming job dedupe key", e))?;
        evict_claim_cap(
            &tx,
            "kamski_job_dedupe",
            self.options.job_dedupe_max_entries,
            now,
        )?;
        tx.commit()
            .map_err(|e| db_err("claiming job dedupe key", e))?;
        Ok(JobClaimOutcome::Claimed)
    }

    fn peek(&self, key: &str) -> StoreResult<Option<JobDedupeRecord>> {
        check_key("job dedupe store", "key", key)?;
        let now = self.now_ms();
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "reading job dedupe record")?;
        tx.execute(
            "DELETE FROM kamski_job_dedupe WHERE key = ?1 AND expires_at_ms <= ?2",
            rusqlite::params![key, ms(now)],
        )
        .map_err(|e| db_err("sweeping expired job dedupe record", e))?;
        let record = read_record(&tx, key)?;
        tx.commit()
            .map_err(|e| db_err("reading job dedupe record", e))?;
        Ok(record)
    }

    fn complete(&self, key: &str, claim_id: &str, retain_completed_ms: u64) -> StoreResult<bool> {
        check_key("job dedupe store", "key", key)?;
        check_key("job dedupe store", "claim_id", claim_id)?;
        let now = self.now_ms();
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "completing job dedupe claim")?;
        tx.execute(
            "DELETE FROM kamski_job_dedupe WHERE key = ?1 AND expires_at_ms <= ?2",
            rusqlite::params![key, ms(now)],
        )
        .map_err(|e| db_err("sweeping expired job dedupe record", e))?;
        let changed = if retain_completed_ms == 0 {
            tx.execute(
                "DELETE FROM kamski_job_dedupe WHERE key = ?1 AND claim_id = ?2",
                rusqlite::params![key, claim_id],
            )
        } else {
            tx.execute(
                "UPDATE kamski_job_dedupe
                 SET state = 'completed', expires_at_ms = ?3
                 WHERE key = ?1 AND claim_id = ?2",
                rusqlite::params![key, claim_id, ms(now.saturating_add(retain_completed_ms))],
            )
        }
        .map_err(|e| db_err("completing job dedupe claim", e))?;
        tx.commit()
            .map_err(|e| db_err("completing job dedupe claim", e))?;
        Ok(changed > 0)
    }

    fn release(&self, key: &str, claim_id: &str) -> StoreResult<bool> {
        check_key("job dedupe store", "key", key)?;
        check_key("job dedupe store", "claim_id", claim_id)?;
        let now = self.now_ms();
        let changed = self
            .conn()
            .execute(
                "DELETE FROM kamski_job_dedupe
                 WHERE key = ?1 AND claim_id = ?2 AND expires_at_ms > ?3",
                rusqlite::params![key, claim_id, ms(now)],
            )
            .map_err(|e| db_err("releasing job dedupe claim", e))?;
        Ok(changed > 0)
    }

    fn scope(&self) -> Scope {
        self.scope
    }
}
