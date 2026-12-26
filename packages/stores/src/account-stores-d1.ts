import type { D1DatabaseLike, D1PreparedStatementLike } from "@kamski-js/core";
import {
  createSqlMailOutboxStore,
  createSqlPasswordResetStore,
  type AccountSqlExecutor,
  type AccountSqlStatement,
} from "./account-sql.ts";
import type { MailOutboxStore } from "./mail-outbox-store.ts";
import type { PasswordResetCredentialTable, PasswordResetStore } from "./password-reset-store.ts";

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
