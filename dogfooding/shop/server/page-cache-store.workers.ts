import { createKvPageCacheStore } from "@kamski-js/stores/kv";
import { kvBinding } from "@kamski-js/frontend";
import { type PageCacheStoreDeclaration } from "@kamski-js/stores";

export const pageCacheStore: PageCacheStoreDeclaration = (env) => {
  return createKvPageCacheStore(kvBinding(env, "PAGE_CACHE"));
};
