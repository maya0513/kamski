import {
  createKvPageCacheStore,
  kvBinding,
  type PageCacheStoreDeclaration,
} from "@kamski-js/frontend";

export const pageCacheStore: PageCacheStoreDeclaration = (env) => {
  return createKvPageCacheStore(kvBinding(env, "PAGE_CACHE"));
};
