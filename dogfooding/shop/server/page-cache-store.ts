import type { PageCacheStoreDeclaration } from "@kamski-js/stores";
import { createSqlitePageCacheStore } from "@kamski-js/stores/sqlite";
import { join } from "node:path";

const dbPath = join(process.cwd(), ".data", "corner-shop.db");

export const pageCacheStore: PageCacheStoreDeclaration = () => {
  return createSqlitePageCacheStore({ path: dbPath });
};
