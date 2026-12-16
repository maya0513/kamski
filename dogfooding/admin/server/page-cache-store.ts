import type { PageCacheStoreDeclaration } from "@kamski-js/stores";
import { createSqlitePageCacheStore, storeEncryption } from "@kamski-js/stores/sqlite";
import { join } from "node:path";
import { storeEncryptionSecretSpec } from "./secrets.ts";

const dbPath = join(process.cwd(), ".data", "sessions.db");

export const pageCacheStore: PageCacheStoreDeclaration = () => {
  return createSqlitePageCacheStore({
    encryption: storeEncryption(storeEncryptionSecretSpec),
    path: dbPath,
  });
};
