import { requireWorkerBinding, type KvNamespaceLike } from "@kamski-js/backend";
import { createKvPageCacheStore, type PageCacheStoreDeclaration } from "@kamski-js/frontend";

export const pageCacheStore: PageCacheStoreDeclaration = (env) =>
  createKvPageCacheStore(requireWorkerBinding<KvNamespaceLike>(env, "PAGE_CACHE", "kv"));
