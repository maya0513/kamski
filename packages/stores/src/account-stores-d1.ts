import type { D1DatabaseLike, D1PreparedStatementLike } from "@kamski-js/core";
import {
  createSqlMailOutboxStore,
  type AccountSqlExecutor,
  type AccountSqlStatement,
} from "./account-sql.ts";
import { createSqlPasswordResetStore } from "./password-reset-sql.ts";
import type { MailOutboxStore } from "./mail-outbox-store.ts";
import { createSqlPasswordChangeStore } from "./password-change-sql.ts";
import type { PasswordChangeStore } from "./password-change-store.ts";
import type {
  PasswordCredentialTable,
  PasswordResetCredentialTable,
  PasswordResetStore,
} from "./password-reset-store.ts";

function executorOf(db: D1DatabaseLike): AccountSqlExecutor {
  const prepare = (statement: AccountSqlStatement): D1PreparedStatementLike =>
    db.prepare(statement.sql).bind(...statement.params);
  return {
    ensure: async (statements): Promise<void> => {
      await db.batch(statements.map((statement) => prepare(statement)));
    },
    query: async (statement): Promise<Record<string, unknown>[]> => {
      const { results } = await prepare(statement).all();
      return results;
    },
    transact: async (statements): Promise<Record<string, unknown>[][]> => {
      const results = await db.batch(statements.map((statement) => prepare(statement)));
      return results.map((result) => result.results);
    },
  };
}

export function createD1MailOutboxStore(db: D1DatabaseLike): MailOutboxStore {
  return createSqlMailOutboxStore(executorOf(db), { scope: "shared" });
}

export function createD1PasswordResetStore(
  db: D1DatabaseLike,
  options: { credentials: PasswordResetCredentialTable },
): PasswordResetStore {
  return createSqlPasswordResetStore(executorOf(db), options.credentials, { scope: "shared" });
}

export function createD1PasswordChangeStore(
  db: D1DatabaseLike,
  options: { credentials: PasswordCredentialTable },
): PasswordChangeStore {
  return createSqlPasswordChangeStore(executorOf(db), options.credentials, { scope: "shared" });
}
