import type { ServerPlatform } from "@kamski-js/frontend";
import type { PageCacheStoreDeclaration } from "@kamski-js/stores";
import type { AppBindings, AppEnv } from "./env.ts";
import { createSqlitePageCacheStore } from "@kamski-js/stores/sqlite";
import { join } from "node:path";

const dbPath = join(process.cwd(), ".data", "corner-shop.db");

export const pageCacheStore: PageCacheStoreDeclaration<ServerPlatform<AppEnv, AppBindings>> =
  () => {
  return createSqlitePageCacheStore({ path: dbPath });
};
