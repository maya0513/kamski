import { createSqlMailOutboxStore, type AccountSqlExecutor } from "./account-sql.ts";
import { createSqlPasswordResetStore } from "./password-reset-sql.ts";
import type { MailOutboxStore } from "./mail-outbox-store.ts";
import { createSqlPasswordChangeStore } from "./password-change-sql.ts";
import type { PasswordChangeStore } from "./password-change-store.ts";
import type {
  PasswordCredentialTable,
  PasswordResetCredentialTable,
  PasswordResetStore,
} from "./password-reset-store.ts";
import { openSqliteDriver, type SqliteDriver } from "./sqlite-driver.ts";

export interface SqliteMailOutboxStore extends MailOutboxStore {
  close(): void;
}

export interface SqlitePasswordResetStore extends PasswordResetStore {
  close(): void;
}

export interface SqlitePasswordChangeStore extends PasswordChangeStore {
  close(): void;
}

export type SqliteAccountStoreOptions = { driver: SqliteDriver } | { path: string };

function executorOf(driver: SqliteDriver): AccountSqlExecutor {
  return {
    ensure: async (statements): Promise<void> => {
      for (const statement of statements) {
        driver.exec(statement.sql);
      }
    },
    query: async (statement): Promise<Record<string, unknown>[]> =>
      driver.prepare(statement.sql).all(...statement.params),
    transact: async (statements): Promise<Record<string, unknown>[][]> => {
      let results: Record<string, unknown>[][] = [];
      driver.transact(() => {
        results = statements.map((statement) =>
          driver.prepare(statement.sql).all(...statement.params),
        );
      });
      return results;
    },
  };
}

function driverOf(options: SqliteAccountStoreOptions): SqliteDriver {
  return "driver" in options ? options.driver : openSqliteDriver(options.path);
}

export function createSqliteMailOutboxStore(
  options: SqliteAccountStoreOptions,
): SqliteMailOutboxStore {
  const driver = driverOf(options);
  return {
    ...createSqlMailOutboxStore(executorOf(driver), { scope: driver.scope }),
    close: (): void => {
      driver.close();
    },
  };
}

export function createSqlitePasswordResetStore(
  options: SqliteAccountStoreOptions & { credentials: PasswordResetCredentialTable },
): SqlitePasswordResetStore {
  const driver = driverOf(options);
  return {
    ...createSqlPasswordResetStore(executorOf(driver), options.credentials, {
      scope: driver.scope,
    }),
    close: (): void => {
      driver.close();
    },
  };
}

export function createSqlitePasswordChangeStore(
  options: SqliteAccountStoreOptions & { credentials: PasswordCredentialTable },
): SqlitePasswordChangeStore {
  const driver = driverOf(options);
  return {
    ...createSqlPasswordChangeStore(executorOf(driver), options.credentials, {
      scope: driver.scope,
    }),
    close: (): void => {
      driver.close();
    },
  };
}
