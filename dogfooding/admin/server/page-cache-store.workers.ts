import {
  createD1PageCacheStore,
  d1Binding,
  type PageCacheStoreDeclaration,
} from "@kamski-js/frontend";

export const pageCacheStore: PageCacheStoreDeclaration = (env) => {
  return createD1PageCacheStore(d1Binding(env, "DB"));
};
