import type { StoreScope } from "@kamski-js/core";
import { assertPositiveInteger, declaredStoreScope } from "@kamski-js/core/internal";
import {
  assertMailOutboxMessage,
  assertMailOutboxNow,
  type ClaimedMailOutboxEntry,
  type MailOutboxClaimOutcome,
  type MailOutboxEntry,
  type MailOutboxInsertResult,
  type MailOutboxMessage,
  type MailOutboxStatus,
  type MailOutboxStore,
} from "./mail-outbox-store.ts";
import {
  assertIssuePasswordResetInput,
  assertPasswordResetCredentialTable,
  assertRedeemPasswordResetInput,
  type PasswordResetCredentialTable,
  type PasswordResetStore,
  type RedeemPasswordResetResult,
} from "./password-reset-store.ts";

export type AccountSqlParam = number | string | null;

export interface AccountSqlStatement {
  params: AccountSqlParam[];
  sql: string;
}

export interface AccountSqlExecutor {
  ensure(statements: AccountSqlStatement[]): Promise<void>;
  query(statement: AccountSqlStatement): Promise<Record<string, unknown>[]>;
  transact(statements: AccountSqlStatement[]): Promise<Record<string, unknown>[][]>;
}

const OUTBOX_TABLE = "kamski_mail_outbox";
const TOKEN_TABLE = "kamski_password_reset_tokens";

const OUTBOX_DDL: AccountSqlStatement[] = [
  {
    params: [],
    sql: `CREATE TABLE IF NOT EXISTS ${OUTBOX_TABLE} (id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT, status TEXT NOT NULL, attempts INTEGER NOT NULL, last_error TEXT, created_at INTEGER NOT NULL, next_attempt_at INTEGER, lease_token TEXT, lease_expires_at INTEGER, sent_at INTEGER)`,
  },
  {
    params: [],
    sql: `CREATE INDEX IF NOT EXISTS ${OUTBOX_TABLE}_due ON ${OUTBOX_TABLE} (status, next_attempt_at, created_at, id)`,
  },
];

const TOKEN_DDL: AccountSqlStatement[] = [
  {
    params: [],
    sql: `CREATE TABLE IF NOT EXISTS ${TOKEN_TABLE} (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, redeemed_claim TEXT)`,
  },
  {
    params: [],
    sql: `CREATE INDEX IF NOT EXISTS ${TOKEN_TABLE}_user ON ${TOKEN_TABLE} (user_id)`,
  },
];

const ENTRY_COLUMNS =
  "id, idempotency_key AS idempotencyKey, recipient, subject, body, status, attempts, last_error AS lastError, created_at AS createdAt, next_attempt_at AS nextAttemptAt, lease_expires_at AS leaseExpiresAt, sent_at AS sentAt";

const OUTBOX_STATUSES: ReadonlySet<string> = new Set(["cancelled", "dead", "pending", "sent"]);

function corruptRow(subject: string, field: string): Error {
  return new Error(`${subject} row is corrupt: ${field} does not match the table schema`);
}

function fieldOf(
  subject: string,
  row: Record<string, unknown>,
  field: string,
  matches: (value: unknown) => boolean,
): unknown {
  const value = row[field];
  if (!matches(value)) {
    throw corruptRow(subject, field);
  }
  return value;
}

const isString = (value: unknown): boolean => typeof value === "string";
const isNullableString = (value: unknown): boolean => value === null || typeof value === "string";
const isNumber = (value: unknown): boolean => typeof value === "number";
const isNullableNumber = (value: unknown): boolean => value === null || typeof value === "number";
const isOutboxStatus = (value: unknown): boolean =>
  typeof value === "string" && OUTBOX_STATUSES.has(value);

function entryOf(row: Record<string, unknown>): MailOutboxEntry {
  const field = (name: string, matches: (value: unknown) => boolean): unknown =>
    fieldOf("mail outbox", row, name, matches);
  return {
    attempts: field("attempts", isNumber) as number,
    body: field("body", isNullableString) as string | null,
    createdAt: field("createdAt", isNumber) as number,
    id: field("id", isString) as string,
    idempotencyKey: field("idempotencyKey", isString) as string,
    lastError: field("lastError", isNullableString) as string | null,
    leaseExpiresAt: field("leaseExpiresAt", isNullableNumber) as number | null,
    nextAttemptAt: field("nextAttemptAt", isNullableNumber) as number | null,
    recipient: field("recipient", isString) as string,
    sentAt: field("sentAt", isNullableNumber) as number | null,
    status: field("status", isOutboxStatus) as MailOutboxStatus,
    subject: field("subject", isString) as string,
  };
}

function schemaGate(executor: AccountSqlExecutor, ddl: AccountSqlStatement[]): () => Promise<void> {
  let ready: Promise<void> | null = null;
  return async (): Promise<void> => {
    ready ??= executor.ensure(ddl).catch((error: unknown) => {
      ready = null;
      throw error;
    });
    await ready;
  };
}

function outboxInsert(message: MailOutboxMessage, id: string, now: number): AccountSqlStatement {
  return {
    params: [
      id,
      message.idempotencyKey,
      message.recipient,
      message.subject,
      message.body,
      now,
      now,
    ],
    sql: `INSERT INTO ${OUTBOX_TABLE} (id, idempotency_key, recipient, subject, body, status, attempts, last_error, created_at, next_attempt_at, lease_token, lease_expires_at, sent_at) VALUES (?, ?, ?, ?, ?, 'pending', 0, NULL, ?, ?, NULL, NULL, NULL)`,
  };
}

function completeStatement(
  id: string,
  leaseToken: string,
  outcome: MailOutboxClaimOutcome,
  clearBody: boolean,
  now: number,
): AccountSqlStatement {
  const body = "body = CASE WHEN ? = 1 THEN NULL ELSE body END",
    where = `WHERE id = ? AND lease_token = ? AND status = 'pending' RETURNING id`;
  if (outcome.kind === "sent") {
    return {
      params: [now, clearBody ? 1 : 0, id, leaseToken],
      sql: `UPDATE ${OUTBOX_TABLE} SET status = 'sent', sent_at = ?, next_attempt_at = NULL, lease_token = NULL, lease_expires_at = NULL, last_error = NULL, ${body} ${where}`,
    };
  }
  if (outcome.kind === "cancelled") {
    return {
      params: [clearBody ? 1 : 0, id, leaseToken],
      sql: `UPDATE ${OUTBOX_TABLE} SET status = 'cancelled', next_attempt_at = NULL, lease_token = NULL, lease_expires_at = NULL, ${body} ${where}`,
    };
  }
  return {
    params: [
      outcome.nextAttemptAt,
      outcome.error,
      outcome.nextAttemptAt,
      clearBody ? 1 : 0,
      id,
      leaseToken,
    ],
    sql: `UPDATE ${OUTBOX_TABLE} SET status = CASE WHEN ? IS NULL THEN 'dead' ELSE 'pending' END, last_error = ?, next_attempt_at = ?, lease_token = NULL, lease_expires_at = NULL, ${body} ${where}`,
  };
}

export function createSqlMailOutboxStore(
  executor: AccountSqlExecutor,
  options: { scope: StoreScope },
): MailOutboxStore {
  const scope = declaredStoreScope(options, "createSqlMailOutboxStore");
  const ensure = schemaGate(executor, OUTBOX_DDL);
  return {
    atomicity: "transactional",
    scope,
    cancelPending: async (idempotencyKey, clearBody, now): Promise<boolean> => {
      assertMailOutboxNow(now);
      await ensure();
      const [rows] = await executor.transact([
        {
          params: [clearBody ? 1 : 0, idempotencyKey, now],
          sql: `UPDATE ${OUTBOX_TABLE} SET status = 'cancelled', next_attempt_at = NULL, lease_token = NULL, lease_expires_at = NULL, body = CASE WHEN ? = 1 THEN NULL ELSE body END WHERE idempotency_key = ? AND status = 'pending' AND (lease_expires_at IS NULL OR lease_expires_at <= ?) RETURNING id`,
        },
      ]);
      return (rows as Record<string, unknown>[]).length > 0;
    },
    claimDue: async (now, limit, leaseMs): Promise<ClaimedMailOutboxEntry[]> => {
      assertMailOutboxNow(now);
      assertPositiveInteger("mail outbox claim limit", limit);
      assertPositiveInteger("mail outbox claim leaseMs", leaseMs);
      await ensure();
      const leaseTokens = Array.from({ length: limit }, () => crypto.randomUUID()),
        results = await executor.transact(
          leaseTokens.map((leaseToken) => ({
            params: [leaseToken, now + leaseMs, now, now],
            sql: `UPDATE ${OUTBOX_TABLE} SET attempts = attempts + 1, lease_token = ?, lease_expires_at = ? WHERE id = (SELECT id FROM ${OUTBOX_TABLE} WHERE status = 'pending' AND body IS NOT NULL AND next_attempt_at <= ? AND (lease_expires_at IS NULL OR lease_expires_at <= ?) ORDER BY created_at, rowid LIMIT 1) RETURNING ${ENTRY_COLUMNS}`,
          })),
        ),
        claimed: ClaimedMailOutboxEntry[] = [];
      for (const [index, rows] of results.entries()) {
        const [row] = rows;
        if (row !== undefined) {
          const entry = entryOf(row);
          if (entry.body === null) {
            throw corruptRow("mail outbox", "body");
          }
          claimed.push({
            entry: entry as MailOutboxEntry & { body: string },
            leaseToken: leaseTokens[index] as string,
          });
        }
      }
      return claimed;
    },
    completeClaim: async (id, leaseToken, outcome, clearBody, now): Promise<boolean> => {
      assertMailOutboxNow(now);
      await ensure();
      const [rows] = await executor.transact([
        completeStatement(id, leaseToken, outcome, clearBody, now),
      ]);
      return (rows as Record<string, unknown>[]).length > 0;
    },
    insertIfAbsent: async (message, now): Promise<MailOutboxInsertResult> => {
      assertMailOutboxMessage(message);
      assertMailOutboxNow(now);
      await ensure();
      const id = crypto.randomUUID(),
        insert = outboxInsert(message, id, now),
        [inserted, existing] = await executor.transact([
          { ...insert, sql: `${insert.sql} ON CONFLICT(idempotency_key) DO NOTHING RETURNING id` },
          {
            params: [message.idempotencyKey],
            sql: `SELECT id, status FROM ${OUTBOX_TABLE} WHERE idempotency_key = ?`,
          },
        ]);
      if ((inserted as Record<string, unknown>[]).length > 0) {
        return { id, kind: "inserted" };
      }
      const row = (existing as Record<string, unknown>[])[0] ?? {};
      return {
        id: fieldOf("mail outbox", row, "id", isString) as string,
        kind: "duplicate",
        status: fieldOf("mail outbox", row, "status", isOutboxStatus) as MailOutboxStatus,
      };
    },
    list: async (): Promise<MailOutboxEntry[]> => {
      await ensure();
      const rows = await executor.query({
        params: [],
        sql: `SELECT ${ENTRY_COLUMNS} FROM ${OUTBOX_TABLE} ORDER BY created_at, rowid`,
      });
      return rows.map((row) => entryOf(row));
    },
    requeue: async (idempotencyKey, now): Promise<boolean> => {
      assertMailOutboxNow(now);
      await ensure();
      const [rows] = await executor.transact([
        {
          params: [now, idempotencyKey],
          sql: `UPDATE ${OUTBOX_TABLE} SET status = 'pending', next_attempt_at = ?, lease_token = NULL, lease_expires_at = NULL WHERE idempotency_key = ? AND status = 'dead' AND body IS NOT NULL RETURNING id`,
        },
      ]);
      return (rows as Record<string, unknown>[]).length > 0;
    },
  };
}

export function createSqlPasswordResetStore(
  executor: AccountSqlExecutor,
  credentialsValue: PasswordResetCredentialTable,
  options: { scope: StoreScope },
): PasswordResetStore {
  const scope = declaredStoreScope(options, "createSqlPasswordResetStore");
  const credentials = assertPasswordResetCredentialTable(credentialsValue),
    ensure = schemaGate(executor, [
      ...TOKEN_DDL,
      ...OUTBOX_DDL,
      {
        params: [],
        sql: `CREATE TABLE IF NOT EXISTS ${credentials.table} (${credentials.userIdColumn} TEXT PRIMARY KEY, ${credentials.passwordHashColumn} TEXT NOT NULL, ${credentials.epochColumn} INTEGER NOT NULL)`,
      },
    ]);
  return {
    atomicity: "transactional",
    scope,
    issueReplacingPreviousAndEnqueueingMailAtomically: async (input): Promise<void> => {
      assertIssuePasswordResetInput(input);
      await ensure();
      await executor.transact([
        {
          params: [input.now, input.userId],
          sql: `UPDATE ${TOKEN_TABLE} SET used_at = ? WHERE user_id = ? AND used_at IS NULL`,
        },
        {
          params: [input.tokenHash, input.userId, input.now, input.expiresAt],
          sql: `INSERT INTO ${TOKEN_TABLE} (token_hash, user_id, created_at, expires_at, used_at, redeemed_claim) VALUES (?, ?, ?, ?, NULL, NULL)`,
        },
        outboxInsert(input.mail, crypto.randomUUID(), input.now),
      ]);
    },
    redeemClaimingTokenUpdatingPasswordAndEpochAtomically: async (
      input,
    ): Promise<RedeemPasswordResetResult> => {
      assertRedeemPasswordResetInput(input);
      await ensure();
      const claim = crypto.randomUUID(),
        results = await executor.transact([
          {
            params: [input.now, claim, input.tokenHash, input.now],
            sql: `UPDATE ${TOKEN_TABLE} SET used_at = ?, redeemed_claim = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id`,
          },
          {
            params: [input.now, input.tokenHash, claim],
            sql: `UPDATE ${TOKEN_TABLE} SET used_at = ? WHERE used_at IS NULL AND token_hash <> ? AND user_id IN (SELECT user_id FROM ${TOKEN_TABLE} WHERE redeemed_claim = ?)`,
          },
          {
            params: [input.passwordHash, credentials.initialEpoch + 1, claim, input.passwordHash],
            sql: `INSERT INTO ${credentials.table} (${credentials.userIdColumn}, ${credentials.passwordHashColumn}, ${credentials.epochColumn}) SELECT user_id, ?, ? FROM ${TOKEN_TABLE} WHERE redeemed_claim = ? ON CONFLICT(${credentials.userIdColumn}) DO UPDATE SET ${credentials.passwordHashColumn} = ?, ${credentials.epochColumn} = ${credentials.table}.${credentials.epochColumn} + 1 RETURNING ${credentials.userIdColumn} AS userId, ${credentials.epochColumn} AS epoch`,
          },
        ]);
      const [row] = results[2] as Record<string, unknown>[];
      return row === undefined
        ? { kind: "invalid" }
        : {
            epoch: fieldOf("password reset", row, "epoch", isNumber) as number,
            kind: "redeemed",
            userId: fieldOf("password reset", row, "userId", isString) as string,
          };
    },
  };
}
