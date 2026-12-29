import {
  createSqlMailOutboxStore,
  MAIL_OUTBOX_MIGRATIONS,
  type AccountSqlExecutor,
} from "./account-sql.ts";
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
import { openSqliteDriver, type SqliteDriver } from "./sqlite-driver.ts";
import { migrateSqliteSchema } from "./sqlite-schema.ts";

export type SqliteMailOutboxStore = MailOutboxStore & { close(): void };
export type SqlitePasswordResetStore = PasswordResetStore & { close(): void };
export type SqlitePasswordChangeStore = PasswordChangeStore & { close(): void };

export type SqliteAccountStoreOptions =
  | { driver: SqliteDriver; path?: undefined }
  | { driver?: undefined; path: string };

function resolveDriver(options: SqliteAccountStoreOptions): SqliteDriver {
  return options.driver ?? openSqliteDriver(options.path);
}

function sqliteExecutor(
  driver: SqliteDriver,
  schemas: readonly { migrations: readonly (readonly string[])[]; name: string }[],
): AccountSqlExecutor {
  let ensured = false;
  return {
    ensure: async (): Promise<void> => {
      if (!ensured) {
        for (const schema of schemas) {
          migrateSqliteSchema(driver, schema.name, schema.migrations);
        }
        ensured = true;
      }
    },
    query: async (sql, params = []) => driver.prepare(sql).all(...params),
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

export function createSqliteMailOutboxStore(
  options: SqliteAccountStoreOptions,
): SqliteMailOutboxStore {
  const driver = resolveDriver(options),
    store = createSqlMailOutboxStore(
      sqliteExecutor(driver, [{ migrations: MAIL_OUTBOX_MIGRATIONS, name: "mail_outbox" }]),
      { scope: driver.scope },
    );
  return {
    ...store,
    close: (): void => {
      driver.close();
    },
  };
}

export function createSqlitePasswordResetStore(
  options: SqliteAccountStoreOptions & {
    credentials: PasswordResetCredentialTable;
  },
): SqlitePasswordResetStore {
  const credentials = assertPasswordResetCredentialTable(options.credentials),
    driver = resolveDriver(options),
    store = createSqlPasswordResetStore(
      sqliteExecutor(driver, [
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
      { scope: driver.scope },
    );
  return {
    ...store,
    close: (): void => {
      driver.close();
    },
  };
}

export function createSqlitePasswordChangeStore(
  options: SqliteAccountStoreOptions & {
    credentials: PasswordResetCredentialTable;
  },
): SqlitePasswordChangeStore {
  const credentials = assertPasswordResetCredentialTable(options.credentials),
    driver = resolveDriver(options),
    store = createSqlPasswordChangeStore(
      sqliteExecutor(driver, [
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
      { scope: driver.scope },
    );
  return {
    ...store,
    close: (): void => {
      driver.close();
    },
  };
}
