import { createD1PageCacheStore } from "@kamski-js/stores/d1";
import { d1Binding } from "@kamski-js/frontend";
import { type PageCacheStoreDeclaration } from "@kamski-js/stores";

export const pageCacheStore: PageCacheStoreDeclaration = (env) => {
  return createD1PageCacheStore(d1Binding(env, "DB"));
};
