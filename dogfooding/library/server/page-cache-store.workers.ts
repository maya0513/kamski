import { createKvPageCacheStore } from "@kamski-js/stores/kv";
import type { ServerPlatform } from "@kamski-js/frontend";
import { type PageCacheStoreDeclaration } from "@kamski-js/stores";
import type { AppBindings, AppEnv } from "./env.ts";

export const pageCacheStore: PageCacheStoreDeclaration<ServerPlatform<AppEnv, AppBindings>> = (platform) => {
  return createKvPageCacheStore(platform.bindings.PAGE_CACHE);
};
