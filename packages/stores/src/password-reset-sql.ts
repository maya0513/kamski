import type { StoreScope } from "@kamski-js/core";
import { assertSqlStoreScope, type AccountSqlExecutor } from "./account-sql.ts";
import {
  assertIssuePasswordResetInput,
  assertPasswordResetCredentialTable,
  assertRedeemPasswordResetInput,
  type PasswordResetCredentialTable,
  type PasswordResetStore,
  type RedeemPasswordResetResult,
} from "./password-reset-store.ts";

export function credentialTableStatement(credentials: PasswordResetCredentialTable): string {
  return `CREATE TABLE IF NOT EXISTS ${credentials.table} (${credentials.userIdColumn} TEXT PRIMARY KEY, ${credentials.passwordHashColumn} TEXT NOT NULL, ${credentials.epochColumn} INTEGER NOT NULL)`;
}

export const PASSWORD_RESET_TOKEN_MIGRATIONS: readonly (readonly string[])[] = [
  [
    "CREATE TABLE IF NOT EXISTS kamski_password_reset_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER, claim_id TEXT)",
    "CREATE INDEX IF NOT EXISTS kamski_password_reset_tokens_user ON kamski_password_reset_tokens (user_id)",
  ],
];

function shown(value: unknown): string {
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

function corruptCredentialRow(
  kind: "password change" | "password reset",
  row: Record<string, unknown>,
  credentials: PasswordResetCredentialTable,
  field: string,
): Error {
  return new Error(
    `${kind} row (userId ${shown(row.userId)}) is corrupt: ${field} does not match the table schema; fix or delete that credential row in ${credentials.table}, then retry`,
  );
}

export function decodeCredentialRow(
  kind: "password change" | "password reset",
  row: Record<string, unknown>,
  credentials: PasswordResetCredentialTable,
): { epoch: number; userId: string } {
  if (typeof row.userId !== "string" || row.userId.length === 0) {
    throw corruptCredentialRow(kind, row, credentials, "userId");
  }
  if (typeof row.epoch !== "number" || !Number.isInteger(row.epoch)) {
    throw corruptCredentialRow(kind, row, credentials, "epoch");
  }
  return { epoch: row.epoch, userId: row.userId };
}

export function createSqlPasswordResetStore(
  executor: AccountSqlExecutor,
  credentialsInput: PasswordResetCredentialTable,
  options: { scope: StoreScope },
): PasswordResetStore {
  const credentials = assertPasswordResetCredentialTable(credentialsInput),
    scope = assertSqlStoreScope(
      "createSqlPasswordResetStore",
      (options as { scope?: unknown } | undefined)?.scope,
    );
  return {
    atomicity: "transactional",
    issueReplacingPreviousAndEnqueueingMailAtomically: async (input): Promise<void> => {
      assertIssuePasswordResetInput(input);
      await executor.ensure();
      await executor.transact([
        {
          params: [input.now, input.userId],
          sql: "UPDATE kamski_password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL AND claim_id IS NULL",
        },
        {
          params: [input.tokenHash, input.userId, input.expiresAt, input.now],
          sql: "INSERT INTO kamski_password_reset_tokens (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(token_hash) DO UPDATE SET user_id = excluded.user_id, expires_at = excluded.expires_at, created_at = excluded.created_at, used_at = NULL, claim_id = NULL",
        },
        {
          params: [
            crypto.randomUUID(),
            input.mail.idempotencyKey,
            input.mail.recipient,
            input.mail.subject,
            input.mail.body,
            input.mail.html ?? null,
            input.now,
            input.now,
          ],
          sql: "INSERT INTO kamski_mail_outbox (id, idempotency_key, recipient, subject, body, html, status, attempts, created_at, next_attempt_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)",
        },
      ]);
    },
    redeemClaimingTokenUpdatingPasswordAndEpochAtomically: async (
      input,
    ): Promise<RedeemPasswordResetResult> => {
      assertRedeemPasswordResetInput(input);
      await executor.ensure();
      const claim = crypto.randomUUID(),
        results = await executor.transact([
          {
            params: [input.tokenHash, claim, input.now],
            sql: "UPDATE kamski_password_reset_tokens SET claim_id = ?2 WHERE token_hash = ?1 AND used_at IS NULL AND claim_id IS NULL AND expires_at > ?3 RETURNING user_id",
          },
          {
            params: [input.now, input.tokenHash, claim],
            sql: "UPDATE kamski_password_reset_tokens SET used_at = ?1 WHERE user_id = (SELECT user_id FROM kamski_password_reset_tokens WHERE claim_id = ?3) AND token_hash <> ?2 AND used_at IS NULL",
          },
          {
            params: [input.passwordHash, credentials.initialEpoch + 1, claim],
            sql: `INSERT INTO ${credentials.table} (${credentials.userIdColumn}, ${credentials.passwordHashColumn}, ${credentials.epochColumn}) SELECT user_id, ?1, ?2 FROM kamski_password_reset_tokens WHERE claim_id = ?3 ON CONFLICT(${credentials.userIdColumn}) DO UPDATE SET ${credentials.passwordHashColumn} = excluded.${credentials.passwordHashColumn}, ${credentials.epochColumn} = ${credentials.table}.${credentials.epochColumn} + 1 RETURNING ${credentials.epochColumn} AS epoch, ${credentials.userIdColumn} AS userId`,
          },
          {
            params: [input.now, claim],
            sql: "UPDATE kamski_password_reset_tokens SET used_at = ?1 WHERE claim_id = ?2",
          },
        ]),
        row = results[2]?.[0];
      if (row === undefined) {
        return { kind: "invalid" };
      }
      const credential = decodeCredentialRow("password reset", row, credentials);
      return { epoch: credential.epoch, kind: "redeemed", userId: credential.userId };
    },
    scope,
  };
}
