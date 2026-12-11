import { requireWorkerBinding, type D1DatabaseLike } from "@kamski-js/backend";
import { createD1PageCacheStore, type PageCacheStoreDeclaration } from "@kamski-js/frontend";

export const pageCacheStore: PageCacheStoreDeclaration = (env) =>
  createD1PageCacheStore(requireWorkerBinding<D1DatabaseLike>(env, "DB", "d1"));
