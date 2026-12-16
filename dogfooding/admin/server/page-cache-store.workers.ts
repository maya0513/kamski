import { createD1PageCacheStore, storeEncryption } from "@kamski-js/stores/d1";
import { d1Binding } from "@kamski-js/frontend";
import { type PageCacheStoreDeclaration } from "@kamski-js/stores";
import { storeEncryptionSecretSpec } from "./secrets.ts";

export const pageCacheStore: PageCacheStoreDeclaration = (env) => {
  return createD1PageCacheStore(d1Binding(env, "DB"), {
    encryption: storeEncryption(storeEncryptionSecretSpec, env),
  });
};
