import type { D1DatabaseLike } from "@kamski-js/core";
import {
  createSqlMailOutboxStore,
  MAIL_OUTBOX_MIGRATIONS,
  type AccountSqlExecutor,
} from "./account-sql.ts";
import { createD1SchemaGate } from "./d1-migration.ts";
import type { MailOutboxStore } from "./mail-outbox-store.ts";
import { createSqlPasswordChangeStore } from "./password-change-sql.ts";
import type { PasswordChangeStore } from "./password-change-store.ts";
import {
  credentialTableStatement,
  createSqlPasswordResetStore,
  PASSWORD_RESET_TOKEN_MIGRATIONS,
} from "./password-reset-sql.ts";
import {
  assertPasswordResetCredentialTable,
  type PasswordResetCredentialTable,
  type PasswordResetStore,
} from "./password-reset-store.ts";

function d1Executor(
  db: D1DatabaseLike,
  schemas: readonly { migrations: readonly (readonly string[])[]; name: string }[],
): AccountSqlExecutor {
  const gates = schemas.map((schema) =>
    createD1SchemaGate(db, schema.name, { migrations: schema.migrations }),
  );
  return {
    ensure: async (): Promise<void> => {
      for (const gate of gates) {
        await gate();
      }
    },
    query: async (sql, params = []): Promise<Record<string, unknown>[]> => {
      const result = await db
        .prepare(sql)
        .bind(...(params as never[]))
        .all();
      return result.results;
    },
    transact: async (statements): Promise<Record<string, unknown>[][]> => {
      const results = await db.batch(
        statements.map((statement) =>
          db.prepare(statement.sql).bind(...(statement.params as never[])),
        ),
      );
      return results.map((result) => result.results);
    },
  };
}

export function createD1MailOutboxStore(db: D1DatabaseLike): MailOutboxStore {
  return createSqlMailOutboxStore(
    d1Executor(db, [{ migrations: MAIL_OUTBOX_MIGRATIONS, name: "mail_outbox" }]),
    {
      scope: "shared",
    },
  );
}

export function createD1PasswordResetStore(
  db: D1DatabaseLike,
  options: { credentials: PasswordResetCredentialTable },
): PasswordResetStore {
  const credentials = assertPasswordResetCredentialTable(options.credentials);
  return createSqlPasswordResetStore(
    d1Executor(db, [
      { migrations: MAIL_OUTBOX_MIGRATIONS, name: "mail_outbox" },
      {
        migrations: [
          [
            ...(PASSWORD_RESET_TOKEN_MIGRATIONS[0] as string[]),
            credentialTableStatement(credentials),
          ],
        ],
        name: "password_reset",
      },
    ]),
    credentials,
    { scope: "shared" },
  );
}

export function createD1PasswordChangeStore(
  db: D1DatabaseLike,
  options: { credentials: PasswordResetCredentialTable },
): PasswordChangeStore {
  const credentials = assertPasswordResetCredentialTable(options.credentials);
  return createSqlPasswordChangeStore(
    d1Executor(db, [
      {
        migrations: [
          [
            ...(PASSWORD_RESET_TOKEN_MIGRATIONS[0] as string[]),
            credentialTableStatement(credentials),
          ],
        ],
        name: "password_change",
      },
    ]),
    credentials,
    { scope: "shared" },
  );
}
