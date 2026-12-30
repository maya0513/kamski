import type { ServerPlatform } from "@kamski-js/frontend";
import type { PageCacheStoreDeclaration } from "@kamski-js/stores";
import type { AppBindings, AppEnv } from "./env.ts";
import { createSqlitePageCacheStore, storeEncryption } from "@kamski-js/stores/sqlite";
import { join } from "node:path";
import { storeEncryptionSecretSpec } from "./secrets.ts";

const dbPath = join(process.cwd(), ".data", "sessions.db");

export const pageCacheStore: PageCacheStoreDeclaration<ServerPlatform<AppEnv, AppBindings>> =
  () => {
  return createSqlitePageCacheStore({
    encryption: storeEncryption(storeEncryptionSecretSpec),
    path: dbPath,
  });
};
