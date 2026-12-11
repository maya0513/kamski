import type { PageCacheStoreDeclaration } from "@kamski-js/frontend";
import { createSqlitePageCacheStore } from "@kamski-js/frontend/sqlite";
import { join } from "node:path";

const dbPath = join(process.cwd(), ".data", "corner-shop.db");

export const pageCacheStore: PageCacheStoreDeclaration = () => {
  return createSqlitePageCacheStore({ path: dbPath });
};
