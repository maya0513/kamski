import { createD1PageCacheStore, storeEncryption } from "@kamski-js/stores/d1";
import type { ServerPlatform } from "@kamski-js/frontend";
import { type PageCacheStoreDeclaration } from "@kamski-js/stores";
import type { AppBindings, AppEnv } from "./env.ts";
import { storeEncryptionSecretSpec } from "./secrets.ts";

export const pageCacheStore: PageCacheStoreDeclaration<ServerPlatform<AppEnv, AppBindings>> = (platform) => {
  return createD1PageCacheStore(platform.bindings.DB, {
    encryption: storeEncryption(storeEncryptionSecretSpec, {
      ...platform.env,
      ...platform.bindings,
    }),
  });
};
