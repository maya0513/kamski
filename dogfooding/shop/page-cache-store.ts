import type { PageCacheStoreDeclaration } from "@kamski-js/frontend";
import { createSqlitePageCacheStore } from "@kamski-js/frontend/sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const dbPath = join(process.cwd(), ".data", "corner-shop.db");

export const pageCacheStore: PageCacheStoreDeclaration = () => {
  mkdirSync(dirname(dbPath), { recursive: true });
  return createSqlitePageCacheStore({ path: dbPath });
};
