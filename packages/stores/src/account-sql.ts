import type { StoreScope } from "@kamski-js/core";
import { errorMessage } from "@kamski-js/core/internal";
import {
  assertMailOutboxClaimOptions,
  assertMailOutboxMessage,
  assertMailOutboxTime,
  type MailOutboxEntry,
  type MailOutboxClaim,
  type MailOutboxStatus,
  type MailOutboxStore,
} from "./mail-outbox-store.ts";

export interface AccountSqlStatement {
  params: (number | string | null)[];
  sql: string;
}

export interface AccountSqlExecutor {
  ensure(): Promise<void>;
  query(sql: string, params?: (number | string | null)[]): Promise<Record<string, unknown>[]>;
  transact(statements: AccountSqlStatement[]): Promise<Record<string, unknown>[][]>;
}

export const MAIL_OUTBOX_MIGRATIONS: readonly (readonly string[])[] = [
  [
    "CREATE TABLE IF NOT EXISTS kamski_mail_outbox (id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT, status TEXT NOT NULL, attempts INTEGER NOT NULL, created_at INTEGER NOT NULL, next_attempt_at INTEGER, lease_token TEXT, lease_expires_at INTEGER, sent_at INTEGER, last_error TEXT)",
    "CREATE INDEX IF NOT EXISTS kamski_mail_outbox_due ON kamski_mail_outbox (status, next_attempt_at)",
  ],
  ["ALTER TABLE kamski_mail_outbox ADD COLUMN html TEXT"],
];

export const MAIL_OUTBOX_COLUMNS =
  "id, idempotency_key AS idempotencyKey, recipient, subject, body, html, status, attempts, created_at AS createdAt, next_attempt_at AS nextAttemptAt, lease_expires_at AS leaseExpiresAt, sent_at AS sentAt, last_error AS lastError, rowid AS rowId";

const STATUSES: ReadonlySet<string> = new Set(["cancelled", "dead", "pending", "sent"]);

function shown(value: unknown): string {
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

export function mailOutboxRowLocator(row: Record<string, unknown>, fallbackKey?: string): string {
  const parts: string[] = [];
  if (typeof row.id === "string" || typeof row.id === "number") {
    parts.push(`id ${shown(row.id)}`);
  }
  const key = row.idempotencyKey ?? fallbackKey;
  if (typeof key === "string" || typeof key === "number") {
    parts.push(`idempotencyKey ${shown(key)}`);
  }
  if (typeof row.rowId === "number") {
    parts.push(`rowId ${row.rowId}`);
  }
  return parts.length === 0 ? "(no identifying field is readable)" : `(${parts.join(", ")})`;
}

export function mailOutboxCorruptError(
  row: Record<string, unknown>,
  field: string,
  fallbackKey?: string,
): Error {
  return new Error(
    `mail outbox row ${mailOutboxRowLocator(row, fallbackKey)} is corrupt: ${field} does not match the table schema; fix or delete that row in kamski_mail_outbox, then retry`,
  );
}

function isIntegerOrNull(value: unknown): boolean {
  return value === null || (typeof value === "number" && Number.isInteger(value));
}

export function decodeMailOutboxRow(
  row: Record<string, unknown>,
  options: { requireBody?: boolean } = {},
): MailOutboxEntry {
  const corrupt = (field: string): never => {
    throw mailOutboxCorruptError(row, field);
  };
  for (const field of ["id", "idempotencyKey", "recipient", "subject"]) {
    if (typeof row[field] !== "string") {
      corrupt(field);
    }
  }
  for (const field of ["body", "html", "lastError"]) {
    if (
      typeof row[field] !== "string" &&
      (row[field] !== null || (field === "body" && options.requireBody === true))
    ) {
      corrupt(field);
    }
  }
  if (typeof row.status !== "string" || !STATUSES.has(row.status)) {
    corrupt("status");
  }
  for (const field of ["attempts", "createdAt"]) {
    if (
      typeof row[field] !== "number" ||
      !Number.isInteger(row[field]) ||
      (field === "attempts" && row[field] < 0)
    ) {
      corrupt(field);
    }
  }
  for (const field of ["nextAttemptAt", "leaseExpiresAt", "sentAt"]) {
    if (!isIntegerOrNull(row[field])) {
      corrupt(field);
    }
  }
  return {
    attempts: row.attempts as number,
    body: row.body as string | null,
    createdAt: row.createdAt as number,
    html: row.html as string | null,
    id: row.id as string,
    idempotencyKey: row.idempotencyKey as string,
    lastError: row.lastError as string | null,
    leaseExpiresAt: row.leaseExpiresAt as number | null,
    nextAttemptAt: row.nextAttemptAt as number | null,
    recipient: row.recipient as string,
    sentAt: row.sentAt as number | null,
    status: row.status as MailOutboxStatus,
    subject: row.subject as string,
  };
}

export function assertSqlStoreScope(factory: string, scope: unknown): StoreScope {
  if (scope !== "process" && scope !== "host" && scope !== "shared") {
    throw new Error(
      `${factory} must declare scope "process", "host", or "shared" for the database it wraps`,
    );
  }
  return scope;
}

async function claimMailOutboxDue(
  executor: AccountSqlExecutor,
  now: number,
  limit: number,
  leaseMs: number,
): Promise<{ claimed: MailOutboxClaim[]; corrupt: string[] }> {
  assertMailOutboxTime(now);
  assertMailOutboxClaimOptions(limit, leaseMs);
  await executor.ensure();
  const leaseToken = crypto.randomUUID(),
    claimSql = `UPDATE kamski_mail_outbox SET attempts = attempts + 1, lease_token = ?, lease_expires_at = ? WHERE rowid = (SELECT rowid FROM kamski_mail_outbox WHERE status = 'pending' AND next_attempt_at <= ? AND (lease_expires_at IS NULL OR lease_expires_at <= ?) ORDER BY created_at, rowid LIMIT 1) RETURNING ${MAIL_OUTBOX_COLUMNS}`,
    results = await executor.transact(
      Array.from({ length: limit }, () => ({
        params: [leaseToken, now + leaseMs, now, now],
        sql: claimSql,
      })),
    ),
    claimed: { entry: MailOutboxEntry; leaseToken: string }[] = [],
    corrupt: string[] = [],
    quarantine: AccountSqlStatement[] = [];
  for (const rows of results) {
    for (const row of rows) {
      try {
        claimed.push({
          entry: decodeMailOutboxRow(row, { requireBody: true }),
          leaseToken,
        });
      } catch (error) {
        const message = errorMessage(error);
        corrupt.push(message);
        let locator: { column: string; value: number | string | null };
        if (typeof row.rowId === "number") {
          locator = { column: "rowid", value: row.rowId };
        } else if (typeof row.id !== "string" && typeof row.idempotencyKey === "string") {
          locator = { column: "idempotency_key", value: row.idempotencyKey };
        } else {
          locator = {
            column: "id",
            value: String(row.id),
          };
        }
        quarantine.push({
          params: [message, locator.value, leaseToken],
          sql: `UPDATE kamski_mail_outbox SET status = 'dead', last_error = ?, lease_token = NULL, lease_expires_at = NULL WHERE ${locator.column} = ? AND lease_token = ?`,
        });
      }
    }
  }
  if (quarantine.length > 0) {
    await executor.transact(quarantine);
  }
  return { claimed, corrupt };
}

export function createSqlMailOutboxStore(
  executor: AccountSqlExecutor,
  options: { scope: StoreScope },
): MailOutboxStore {
  const scope = assertSqlStoreScope(
    "createSqlMailOutboxStore",
    (options as { scope?: unknown } | undefined)?.scope,
  );
  return {
    atomicity: "transactional",
    cancelPending: async (idempotencyKey, clearBody, now): Promise<boolean> => {
      assertMailOutboxTime(now);
      await executor.ensure();
      const results = await executor.transact([
        {
          params: [clearBody ? 1 : 0, idempotencyKey, now],
          sql: "UPDATE kamski_mail_outbox SET status = 'cancelled', body = CASE WHEN ?1 THEN NULL ELSE body END, html = CASE WHEN ?1 THEN NULL ELSE html END, lease_token = NULL, lease_expires_at = NULL WHERE idempotency_key = ?2 AND status = 'pending' AND (lease_expires_at IS NULL OR lease_expires_at <= ?3) RETURNING id",
        },
      ]);
      return (results[0] as Record<string, unknown>[]).length > 0;
    },
    claimDue: async (
      now,
      limit,
      leaseMs,
    ): Promise<{ claimed: MailOutboxClaim[]; corrupt: string[] }> =>
      claimMailOutboxDue(executor, now, limit, leaseMs),
    completeClaim: async (id, leaseToken, outcome, clearBody, now): Promise<boolean> => {
      assertMailOutboxTime(now);
      await executor.ensure();
      let status: MailOutboxStatus = "pending";
      if (outcome.kind === "sent") {
        status = "sent";
      } else if (outcome.kind === "cancelled") {
        status = "cancelled";
      } else if (outcome.nextAttemptAt === null) {
        status = "dead";
      }
      const results = await executor.transact([
        {
          params: [
            status,
            clearBody ? 1 : 0,
            outcome.kind === "sent" ? now : null,
            outcome.kind === "sent" ? 1 : 0,
            outcome.kind === "failed" ? outcome.error : null,
            outcome.kind === "failed" ? outcome.nextAttemptAt : null,
            id,
            leaseToken,
            now,
          ],
          sql: "UPDATE kamski_mail_outbox SET status = ?1, body = CASE WHEN ?2 THEN NULL ELSE body END, html = CASE WHEN ?2 THEN NULL ELSE html END, sent_at = COALESCE(?3, sent_at), last_error = CASE WHEN ?4 THEN NULL ELSE COALESCE(?5, last_error) END, next_attempt_at = ?6, lease_token = NULL, lease_expires_at = NULL WHERE id = ?7 AND lease_token = ?8 AND status = 'pending' AND lease_expires_at > ?9 RETURNING id",
        },
      ]);
      return (results[0] as Record<string, unknown>[]).length > 0;
    },
    insertIfAbsent: async (
      message,
      now,
    ): Promise<{ id: string; kind: "duplicate" | "inserted"; status: MailOutboxStatus }> => {
      assertMailOutboxMessage(message);
      assertMailOutboxTime(now);
      await executor.ensure();
      const id = crypto.randomUUID(),
        results = await executor.transact([
          {
            params: [
              id,
              message.idempotencyKey,
              message.recipient,
              message.subject,
              message.body,
              message.html ?? null,
              now,
              now,
            ],
            sql: "INSERT INTO kamski_mail_outbox (id, idempotency_key, recipient, subject, body, html, status, attempts, created_at, next_attempt_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id, status",
          },
          {
            params: [message.idempotencyKey],
            sql: "SELECT rowid AS rowId, id, status FROM kamski_mail_outbox WHERE idempotency_key = ?",
          },
        ]),
        inserted = results[0]?.[0];
      if (inserted !== undefined) {
        return { id: inserted.id as string, kind: "inserted", status: "pending" };
      }
      const existing = results[1]?.[0];
      if (existing === undefined || typeof existing.id !== "string") {
        throw mailOutboxCorruptError(existing ?? {}, "id", message.idempotencyKey);
      }
      if (typeof existing.status !== "string" || !STATUSES.has(existing.status)) {
        throw mailOutboxCorruptError(existing, "status", message.idempotencyKey);
      }
      return {
        id: existing.id,
        kind: "duplicate",
        status: existing.status as MailOutboxStatus,
      };
    },
    list: async (): Promise<MailOutboxEntry[]> => {
      await executor.ensure();
      const rows = await executor.query(
        `SELECT ${MAIL_OUTBOX_COLUMNS} FROM kamski_mail_outbox ORDER BY created_at, rowid`,
      );
      return rows.map((row) => decodeMailOutboxRow(row));
    },
    requeue: async (idempotencyKey, now): Promise<boolean> => {
      assertMailOutboxTime(now);
      await executor.ensure();
      const results = await executor.transact([
        {
          params: [now, idempotencyKey],
          sql: "UPDATE kamski_mail_outbox SET status = 'pending', lease_token = NULL, lease_expires_at = NULL, next_attempt_at = ? WHERE idempotency_key = ? AND status = 'dead' AND body IS NOT NULL RETURNING id",
        },
      ]);
      return (results[0] as Record<string, unknown>[]).length > 0;
    },
    scope,
  };
}
