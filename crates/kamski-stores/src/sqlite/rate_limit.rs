use super::{SqliteStores, db_err, immediate_tx, ms, unms};
use crate::contract::{Scope, check_key};
use crate::error::StoreResult;
use crate::rate_limit::{
    RateDecision, RateLimitStore, RateTransition, rate_consume, rate_peek, rate_record,
};
use rusqlite::Transaction;

impl SqliteStores {
    fn rate_apply(
        &self,
        key: &str,
        limit: u64,
        window_ms: u64,
        transition: RateTransition,
        write: bool,
    ) -> StoreResult<RateDecision> {
        check_key("rate limit store", "key", key)?;
        // Validate through the same rules as the memory store by
        // checking here before touching the database.
        if limit == 0 {
            return Err(crate::error::StoreError::invalid_argument(
                "rate limit store: limit must be a positive integer, got 0; \
                 declare at least 1, or remove the rate limit declaration",
            ));
        }
        crate::contract::check_positive_ms("rate limit store", "window_ms", window_ms)?;
        let now = self.now_ms();
        let mut conn = self.conn();
        // Consume/record run in an immediate transaction so the
        // check-and-record step is atomic across processes.
        let tx = immediate_tx(&mut conn, "applying rate limit")?;
        let events = read_events(&tx, key)?;
        let (next, decision) = transition(&events, now, limit, window_ms);
        if write {
            tx.execute(
                "DELETE FROM kamski_rate_events WHERE bucket_key = ?1",
                [key],
            )
            .map_err(|e| db_err("rewriting rate limit bucket", e))?;
            let mut stmt = tx
                .prepare(
                    "INSERT INTO kamski_rate_events (bucket_key, event_ms)
                     VALUES (?1, ?2)",
                )
                .map_err(|e| db_err("recording rate limit event", e))?;
            for event in &next {
                stmt.execute(rusqlite::params![key, ms(*event)])
                    .map_err(|e| db_err("recording rate limit event", e))?;
            }
            drop(stmt);
            // Sweep buckets that have fully aged out for this
            // window; other windows' events are younger than their
            // own window only if recorded recently, so bound the
            // sweep to events older than this window and rely on
            // per-bucket pruning on next use.
            tx.execute(
                "DELETE FROM kamski_rate_events
                 WHERE event_ms <= ?1 AND bucket_key = ?2",
                rusqlite::params![ms(now.saturating_sub(window_ms)), key],
            )
            .map_err(|e| db_err("sweeping rate limit events", e))?;
        }
        tx.commit().map_err(|e| db_err("applying rate limit", e))?;
        Ok(decision)
    }
}

fn read_events(tx: &Transaction<'_>, key: &str) -> StoreResult<Vec<u64>> {
    let mut stmt = tx
        .prepare(
            "SELECT event_ms FROM kamski_rate_events
             WHERE bucket_key = ?1 ORDER BY event_ms ASC",
        )
        .map_err(|e| db_err("reading rate limit bucket", e))?;
    let events = stmt
        .query_map([key], |row| row.get::<_, i64>(0))
        .map_err(|e| db_err("reading rate limit bucket", e))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| db_err("reading rate limit bucket", e))?;
    Ok(events.into_iter().map(unms).collect())
}

impl RateLimitStore for SqliteStores {
    fn consume(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision> {
        self.rate_apply(key, limit, window_ms, rate_consume, true)
    }

    fn peek(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision> {
        self.rate_apply(key, limit, window_ms, rate_peek, false)
    }

    fn record(&self, key: &str, limit: u64, window_ms: u64) -> StoreResult<RateDecision> {
        self.rate_apply(key, limit, window_ms, rate_record, true)
    }

    fn reset(&self, key: &str) -> StoreResult<()> {
        check_key("rate limit store", "key", key)?;
        self.conn()
            .execute(
                "DELETE FROM kamski_rate_events WHERE bucket_key = ?1",
                [key],
            )
            .map_err(|e| db_err("resetting rate limit bucket", e))?;
        Ok(())
    }

    fn scope(&self) -> Scope {
        self.scope
    }
}
