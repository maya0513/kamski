import {
  createSqliteDriver,
  createSqliteMailOutboxStore,
  createSqlitePasswordChangeStore,
  createSqlitePasswordResetStore,
} from "@kamski-js/stores/sqlite";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  createShopDbCore,
  shopCredentialTable,
  type ShopDatabase,
  type ShopDb,
} from "./shop-db-core.ts";
import { nodeSqliteExecutor, resolveDatabasePath } from "./shop-db-node.ts";

export type { ShopDatabase, ShopDb } from "./shop-db-core.ts";

export function createShopDb(env: unknown = {}): ShopDatabase {
  const path = resolveDatabasePath(env as Record<string, string | undefined>);
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const client = new DatabaseSync(path);
  client.exec("PRAGMA journal_mode = WAL");
  client.exec("PRAGMA busy_timeout = 5000");
  const driver = createSqliteDriver(client, path === ":memory:" ? "process" : "host");
  return {
    db: createShopDbCore(drizzle(nodeSqliteExecutor(client))),
    mailOutbox: createSqliteMailOutboxStore({ driver }),
    passwordChange: createSqlitePasswordChangeStore({
      credentials: shopCredentialTable,
      driver,
    }),
    passwordReset: createSqlitePasswordResetStore({
      credentials: shopCredentialTable,
      driver,
    }),
  };
}
