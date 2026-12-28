use super::{SqliteStores, db_err, immediate_tx, ms};
use crate::contract::{Atomicity, Scope, check_key, check_positive_ms};
use crate::error::{StoreError, StoreResult};
use crate::mail_outbox::check_message;
use crate::password::{
    ChangeOutcome, CredentialTable, ExpectedHash, OutboxInsert, PasswordChangeStore,
    PasswordResetStore, RedeemOutcome,
};
use rusqlite::{OptionalExtension, Transaction};

/// Read the credential row, naming a corrupt row (non-text hash,
/// non-integer epoch) instead of failing with a bare type error.
fn read_credential(
    tx: &Transaction<'_>,
    table: &CredentialTable,
    user_id: &str,
) -> StoreResult<Option<(String, i64)>> {
    let row = tx
        .query_row(
            &format!(
                "SELECT \"{}\", \"{}\" FROM \"{}\" WHERE \"{}\" = ?1",
                table.password_hash_column, table.epoch_column, table.table, table.user_id_column
            ),
            [user_id],
            |row| {
                Ok((
                    row.get::<_, rusqlite::types::Value>(0)?,
                    row.get::<_, rusqlite::types::Value>(1)?,
                ))
            },
        )
        .optional()
        .map_err(|e| db_err("reading credential row", e))?;
    let Some((hash, epoch)) = row else {
        return Ok(None);
    };
    match (hash, epoch) {
        (rusqlite::types::Value::Text(hash), rusqlite::types::Value::Integer(epoch)) => {
            Ok(Some((hash, epoch)))
        }
        _ => Err(StoreError::corrupt(format!(
            "password store: credential row for user {user_id:?} in table {:?} \
             is corrupt: {:?} must be text and {:?} an integer; fix or delete \
             that row in {:?}",
            table.table, table.password_hash_column, table.epoch_column, table.table
        ))),
    }
}

fn write_credential(
    tx: &Transaction<'_>,
    table: &CredentialTable,
    user_id: &str,
    new_password_hash: &str,
    epoch: i64,
) -> StoreResult<()> {
    tx.execute(
        &format!(
            "INSERT INTO \"{}\" (\"{}\", \"{}\", \"{}\") VALUES (?1, ?2, ?3)
             ON CONFLICT(\"{}\") DO UPDATE SET \"{}\" = ?2, \"{}\" = ?3",
            table.table,
            table.user_id_column,
            table.password_hash_column,
            table.epoch_column,
            table.user_id_column,
            table.password_hash_column,
            table.epoch_column
        ),
        rusqlite::params![user_id, new_password_hash, epoch],
    )
    .map_err(|e| db_err("writing credential row", e))?;
    Ok(())
}

impl PasswordResetStore for SqliteStores {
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
        self.credential_table("password reset store")?;
        let now = self.now_ms();
        let headers = serde_json::to_string(&mail.message.headers).expect("header pairs serialize");
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "issuing password reset token")?;
        tx.execute(
            "DELETE FROM kamski_password_reset_tokens WHERE user_id = ?1",
            [user_id],
        )
        .map_err(|e| db_err("invalidating previous reset tokens", e))?;
        tx.execute(
            "INSERT INTO kamski_password_reset_tokens
                (token_hash, user_id, expires_at_ms)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(token_hash) DO UPDATE
                SET user_id = ?2, expires_at_ms = ?3",
            rusqlite::params![token_hash, user_id, ms(expires_at_ms)],
        )
        .map_err(|e| db_err("recording reset token", e))?;
        tx.execute(
            "INSERT OR IGNORE INTO kamski_mail_outbox
                (idempotency_key, recipient, subject, body, headers, status,
                 attempts, created_at_ms, available_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, 'pending', 0, ?6, ?6)",
            rusqlite::params![
                mail.idempotency_key,
                mail.message.to,
                mail.message.subject,
                mail.message.body,
                headers,
                ms(now)
            ],
        )
        .map_err(|e| db_err("enqueueing reset mail", e))?;
        tx.commit()
            .map_err(|e| db_err("issuing password reset token", e))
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
        let table = self.credential_table("password reset store")?.clone();
        let now = self.now_ms();
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "redeeming password reset token")?;
        let user_id = tx
            .query_row(
                "SELECT user_id FROM kamski_password_reset_tokens
                 WHERE token_hash = ?1 AND expires_at_ms > ?2",
                rusqlite::params![token_hash, ms(now)],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| db_err("reading reset token", e))?;
        let Some(user_id) = user_id else {
            tx.execute(
                "DELETE FROM kamski_password_reset_tokens
                 WHERE token_hash = ?1 AND expires_at_ms <= ?2",
                rusqlite::params![token_hash, ms(now)],
            )
            .map_err(|e| db_err("dropping expired reset token", e))?;
            tx.commit()
                .map_err(|e| db_err("redeeming password reset token", e))?;
            return Ok(None);
        };
        // Claim: delete the user's tokens (this one and every
        // other) in the same transaction as the credential write,
        // so exactly one redemption wins.
        tx.execute(
            "DELETE FROM kamski_password_reset_tokens WHERE user_id = ?1",
            [&user_id],
        )
        .map_err(|e| db_err("claiming reset token", e))?;
        let epoch = read_credential(&tx, &table, &user_id)?
            .map(|(_, epoch)| epoch)
            .unwrap_or(table.initial_epoch)
            + 1;
        write_credential(&tx, &table, &user_id, new_password_hash, epoch)?;
        tx.commit()
            .map_err(|e| db_err("redeeming password reset token", e))?;
        Ok(Some(RedeemOutcome { epoch }))
    }

    fn scope(&self) -> Scope {
        self.scope
    }

    fn atomicity(&self) -> Atomicity {
        Atomicity::Transactional
    }
}

impl PasswordChangeStore for SqliteStores {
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
        let table = self.credential_table("password change store")?.clone();
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "changing password")?;
        let existing = read_credential(&tx, &table, user_id)?;
        let matches = match (expected, &existing) {
            (ExpectedHash::Hash(hash), Some((stored, _))) => hash == stored,
            (ExpectedHash::NoRow, None) => true,
            _ => false,
        };
        if !matches {
            tx.commit().map_err(|e| db_err("changing password", e))?;
            return Ok(None);
        }
        let epoch = existing
            .map(|(_, epoch)| epoch)
            .unwrap_or(table.initial_epoch)
            + 1;
        write_credential(&tx, &table, user_id, new_password_hash, epoch)?;
        tx.execute(
            "DELETE FROM kamski_password_reset_tokens WHERE user_id = ?1",
            [user_id],
        )
        .map_err(|e| db_err("invalidating reset tokens", e))?;
        tx.commit().map_err(|e| db_err("changing password", e))?;
        Ok(Some(ChangeOutcome { epoch }))
    }

    fn scope(&self) -> Scope {
        self.scope
    }

    fn atomicity(&self) -> Atomicity {
        Atomicity::Transactional
    }
}
