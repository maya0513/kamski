use super::{SqliteStores, db_err, immediate_tx, ms, unms};
use crate::contract::{Atomicity, Scope, check_key, check_positive_ms};
use crate::error::{StoreError, StoreResult};
use crate::mail_outbox::{
    BodyRetention, ClaimDue, CorruptOutboxRow, InsertOutcome, MailMessage, MailOutboxStore,
    OutboxEntry, OutboxStatus, check_message,
};
use rusqlite::types::Value as SqlValue;

const COLUMNS: &str = "id, idempotency_key, recipient, subject, body, headers, \
    status, attempts, created_at_ms, available_at_ms, lease_holder, \
    lease_until_ms, last_error";

fn text(value: &SqlValue) -> Option<&str> {
    match value {
        SqlValue::Text(text) => Some(text),
        _ => None,
    }
}

fn integer(value: &SqlValue) -> Option<i64> {
    match value {
        SqlValue::Integer(n) => Some(*n),
        _ => None,
    }
}

/// Decode one row, naming what is wrong instead of failing with a
/// bare type error (A-17 corrupt rows).
fn decode(row: &[SqlValue]) -> Result<OutboxEntry, String> {
    let bad = |field: &str| format!("column {field} has an unreadable value");
    let id = integer(&row[0]).ok_or_else(|| bad("id"))?;
    let idempotency_key = text(&row[1])
        .ok_or_else(|| bad("idempotency_key"))?
        .to_string();
    let recipient = text(&row[2]).ok_or_else(|| bad("recipient"))?.to_string();
    let subject = text(&row[3]).ok_or_else(|| bad("subject"))?.to_string();
    let (body, body_cleared) = match &row[4] {
        SqlValue::Text(body) => (body.clone(), false),
        SqlValue::Null => (String::new(), true),
        _ => return Err(bad("body")),
    };
    let headers: Vec<(String, String)> = text(&row[5])
        .and_then(|text| serde_json::from_str(text).ok())
        .ok_or_else(|| bad("headers"))?;
    let status = match text(&row[6]) {
        Some("pending") => OutboxStatus::Pending,
        Some("sent") => OutboxStatus::Sent,
        Some("dead") => OutboxStatus::Dead,
        Some("cancelled") => OutboxStatus::Cancelled,
        _ => return Err(bad("status")),
    };
    let attempts = integer(&row[7])
        .and_then(|n| u32::try_from(n).ok())
        .ok_or_else(|| bad("attempts"))?;
    let created_at_ms = integer(&row[8])
        .map(unms)
        .ok_or_else(|| bad("created_at_ms"))?;
    let available_at_ms = integer(&row[9])
        .map(unms)
        .ok_or_else(|| bad("available_at_ms"))?;
    let lease_holder = match &row[10] {
        SqlValue::Text(holder) => Some(holder.clone()),
        SqlValue::Null => None,
        _ => return Err(bad("lease_holder")),
    };
    let lease_until_ms = match &row[11] {
        SqlValue::Integer(n) => Some(unms(*n)),
        SqlValue::Null => None,
        _ => return Err(bad("lease_until_ms")),
    };
    let last_error = match &row[12] {
        SqlValue::Text(error) => Some(error.clone()),
        SqlValue::Null => None,
        _ => return Err(bad("last_error")),
    };
    Ok(OutboxEntry {
        id,
        idempotency_key,
        message: MailMessage {
            to: recipient,
            subject,
            body,
            headers,
        },
        body_cleared,
        status,
        attempts,
        created_at_ms,
        available_at_ms,
        lease_holder,
        lease_until_ms,
        last_error,
    })
}

fn read_rows(
    conn: &rusqlite::Connection,
    sql: &str,
    params: &[&dyn rusqlite::ToSql],
) -> StoreResult<Vec<Vec<SqlValue>>> {
    let mut stmt = conn
        .prepare(sql)
        .map_err(|e| db_err("reading mail outbox", e))?;
    let rows = stmt
        .query_map(params, |row| {
            (0..13).map(|i| row.get::<_, SqlValue>(i)).collect()
        })
        .map_err(|e| db_err("reading mail outbox", e))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| db_err("reading mail outbox", e))?;
    Ok(rows)
}

fn corrupt_error(row: &[SqlValue], why: &str) -> StoreError {
    let id = integer(&row[0]).unwrap_or(-1);
    let key = text(&row[1]).unwrap_or("<unreadable>");
    StoreError::corrupt(format!(
        "mail outbox store: row id {id} (idempotency key {key:?}) in \
         kamski_mail_outbox is corrupt: {why}; fix or delete that row in \
         kamski_mail_outbox"
    ))
}

impl MailOutboxStore for SqliteStores {
    fn insert_if_absent(
        &self,
        idempotency_key: &str,
        message: MailMessage,
    ) -> StoreResult<InsertOutcome> {
        check_key("mail outbox store", "idempotency_key", idempotency_key)?;
        check_message("mail outbox store", &message)?;
        let now = self.now_ms();
        let headers = serde_json::to_string(&message.headers).expect("header pairs serialize");
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "inserting mail outbox entry")?;
        let inserted = tx
            .execute(
                "INSERT OR IGNORE INTO kamski_mail_outbox
                    (idempotency_key, recipient, subject, body, headers, status,
                     attempts, created_at_ms, available_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, 'pending', 0, ?6, ?6)",
                rusqlite::params![
                    idempotency_key,
                    message.to,
                    message.subject,
                    message.body,
                    headers,
                    ms(now)
                ],
            )
            .map_err(|e| db_err("inserting mail outbox entry", e))?;
        let rows = read_rows(
            &tx,
            &format!("SELECT {COLUMNS} FROM kamski_mail_outbox WHERE idempotency_key = ?1"),
            &[&idempotency_key],
        )?;
        let row = rows.into_iter().next().ok_or_else(|| {
            StoreError::unavailable("sqlite store: mail outbox entry vanished during insert")
        })?;
        let entry = decode(&row).map_err(|why| corrupt_error(&row, &why))?;
        tx.commit()
            .map_err(|e| db_err("inserting mail outbox entry", e))?;
        Ok(if inserted > 0 {
            InsertOutcome::Inserted(entry)
        } else {
            InsertOutcome::Existing(entry)
        })
    }

    fn claim_due(&self, holder: &str, lease_ms: u64, limit: usize) -> StoreResult<ClaimDue> {
        check_key("mail outbox store", "holder", holder)?;
        check_positive_ms("mail outbox store", "lease_ms", lease_ms)?;
        if limit == 0 {
            return Err(StoreError::invalid_argument(
                "mail outbox store: claim limit must be a positive integer, \
                 got 0; claim at least 1 entry or do not call claim_due",
            ));
        }
        let now = self.now_ms();
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "claiming due mail")?;
        // Read due rows raw so a corrupt row can be quarantined
        // instead of failing the claim (A-17).
        let rows = read_rows(
            &tx,
            &format!(
                "SELECT {COLUMNS} FROM kamski_mail_outbox
                 WHERE status = 'pending' AND available_at_ms <= ?1
                   AND (lease_until_ms IS NULL OR lease_until_ms <= ?1)
                 ORDER BY available_at_ms ASC, id ASC LIMIT ?2"
            ),
            &[&ms(now), &(limit as i64)],
        )?;
        let mut due = ClaimDue::default();
        for row in rows {
            match decode(&row) {
                Ok(mut entry) => {
                    tx.execute(
                        "UPDATE kamski_mail_outbox
                         SET attempts = attempts + 1, lease_holder = ?2,
                             lease_until_ms = ?3
                         WHERE id = ?1",
                        rusqlite::params![entry.id, holder, ms(now.saturating_add(lease_ms))],
                    )
                    .map_err(|e| db_err("leasing mail outbox entry", e))?;
                    entry.attempts += 1;
                    entry.lease_holder = Some(holder.to_string());
                    entry.lease_until_ms = Some(now.saturating_add(lease_ms));
                    due.claimed.push(entry);
                }
                Err(why) => {
                    let id = integer(&row[0]).unwrap_or(-1);
                    let key = text(&row[1]).map(str::to_string);
                    let message = format!(
                        "corrupt row quarantined as dead letter: {why}; fix or \
                         delete row id {id} in kamski_mail_outbox"
                    );
                    tx.execute(
                        "UPDATE kamski_mail_outbox
                         SET status = 'dead', last_error = ?2,
                             lease_holder = NULL, lease_until_ms = NULL
                         WHERE id = ?1",
                        rusqlite::params![id, message],
                    )
                    .map_err(|e| db_err("quarantining corrupt mail row", e))?;
                    due.corrupt.push(CorruptOutboxRow {
                        id,
                        idempotency_key: key,
                        message,
                    });
                }
            }
        }
        tx.commit().map_err(|e| db_err("claiming due mail", e))?;
        Ok(due)
    }

    fn mark_sent(&self, id: i64, holder: &str, retention: BodyRetention) -> StoreResult<bool> {
        check_key("mail outbox store", "holder", holder)?;
        let clear = retention.clears_on(OutboxStatus::Sent);
        let changed = self
            .conn()
            .execute(
                "UPDATE kamski_mail_outbox
                 SET status = 'sent', lease_holder = NULL, lease_until_ms = NULL,
                     body = CASE WHEN ?3 THEN NULL ELSE body END
                 WHERE id = ?1 AND status = 'pending' AND lease_holder = ?2",
                rusqlite::params![id, holder, clear],
            )
            .map_err(|e| db_err("marking mail sent", e))?;
        Ok(changed > 0)
    }

    fn record_failure(
        &self,
        id: i64,
        holder: &str,
        error: &str,
        retry_at_ms: Option<u64>,
        retention: BodyRetention,
    ) -> StoreResult<bool> {
        check_key("mail outbox store", "holder", holder)?;
        let conn = self.conn();
        let changed = match retry_at_ms {
            Some(at) => conn.execute(
                "UPDATE kamski_mail_outbox
                 SET last_error = ?3, available_at_ms = ?4,
                     lease_holder = NULL, lease_until_ms = NULL
                 WHERE id = ?1 AND status = 'pending' AND lease_holder = ?2",
                rusqlite::params![id, holder, error, ms(at)],
            ),
            None => conn.execute(
                "UPDATE kamski_mail_outbox
                 SET status = 'dead', last_error = ?3,
                     lease_holder = NULL, lease_until_ms = NULL,
                     body = CASE WHEN ?4 THEN NULL ELSE body END
                 WHERE id = ?1 AND status = 'pending' AND lease_holder = ?2",
                rusqlite::params![id, holder, error, retention.clears_on(OutboxStatus::Dead)],
            ),
        }
        .map_err(|e| db_err("recording mail failure", e))?;
        Ok(changed > 0)
    }

    fn cancel(&self, id: i64, retention: BodyRetention) -> StoreResult<bool> {
        let now = self.now_ms();
        let changed = self
            .conn()
            .execute(
                "UPDATE kamski_mail_outbox
                 SET status = 'cancelled', lease_holder = NULL,
                     lease_until_ms = NULL,
                     body = CASE WHEN ?3 THEN NULL ELSE body END
                 WHERE id = ?1 AND status = 'pending'
                   AND (lease_until_ms IS NULL OR lease_until_ms <= ?2)",
                rusqlite::params![id, ms(now), retention.clears_on(OutboxStatus::Cancelled)],
            )
            .map_err(|e| db_err("cancelling mail", e))?;
        Ok(changed > 0)
    }

    fn requeue(&self, id: i64) -> StoreResult<bool> {
        let now = self.now_ms();
        let changed = self
            .conn()
            .execute(
                "UPDATE kamski_mail_outbox
                 SET status = 'pending', attempts = 0, available_at_ms = ?2,
                     lease_holder = NULL, lease_until_ms = NULL
                 WHERE id = ?1 AND status = 'dead' AND body IS NOT NULL",
                rusqlite::params![id, ms(now)],
            )
            .map_err(|e| db_err("requeueing mail", e))?;
        Ok(changed > 0)
    }

    fn get(&self, id: i64) -> StoreResult<Option<OutboxEntry>> {
        let conn = self.conn();
        let rows = read_rows(
            &conn,
            &format!("SELECT {COLUMNS} FROM kamski_mail_outbox WHERE id = ?1"),
            &[&id],
        )?;
        match rows.into_iter().next() {
            None => Ok(None),
            Some(row) => decode(&row)
                .map(Some)
                .map_err(|why| corrupt_error(&row, &why)),
        }
    }

    fn get_by_key(&self, idempotency_key: &str) -> StoreResult<Option<OutboxEntry>> {
        check_key("mail outbox store", "idempotency_key", idempotency_key)?;
        let conn = self.conn();
        let rows = read_rows(
            &conn,
            &format!("SELECT {COLUMNS} FROM kamski_mail_outbox WHERE idempotency_key = ?1"),
            &[&idempotency_key],
        )?;
        match rows.into_iter().next() {
            None => Ok(None),
            Some(row) => decode(&row)
                .map(Some)
                .map_err(|why| corrupt_error(&row, &why)),
        }
    }

    fn list(
        &self,
        status: Option<OutboxStatus>,
        limit: usize,
        offset: usize,
    ) -> StoreResult<Vec<OutboxEntry>> {
        let conn = self.conn();
        let rows = match status {
            Some(status) => read_rows(
                &conn,
                &format!(
                    "SELECT {COLUMNS} FROM kamski_mail_outbox WHERE status = ?1
                     ORDER BY id ASC LIMIT ?2 OFFSET ?3"
                ),
                &[&status.as_str(), &(limit as i64), &(offset as i64)],
            )?,
            None => read_rows(
                &conn,
                &format!(
                    "SELECT {COLUMNS} FROM kamski_mail_outbox
                     ORDER BY id ASC LIMIT ?1 OFFSET ?2"
                ),
                &[&(limit as i64), &(offset as i64)],
            )?,
        };
        rows.iter()
            .map(|row| decode(row).map_err(|why| corrupt_error(row, &why)))
            .collect()
    }

    fn scope(&self) -> Scope {
        self.scope
    }

    fn atomicity(&self) -> Atomicity {
        Atomicity::Transactional
    }
}
