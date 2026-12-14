import { drizzle } from "drizzle-orm/sqlite-proxy";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createShopDbCore, type ShopDb } from "./shop-db-core.server.ts";
import { nodeSqliteExecutor, resolveDatabasePath } from "./shop-db-node.server.ts";

export type { ShopDb } from "./shop-db-core.server.ts";

export function createShopDb(_env?: unknown): ShopDb {
  const path = resolveDatabasePath(process.env);
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const client = new DatabaseSync(path);
  client.exec("PRAGMA journal_mode = WAL");
  client.exec("PRAGMA busy_timeout = 5000");
  return createShopDbCore(drizzle(nodeSqliteExecutor(client)));
}
