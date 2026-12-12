import { requireWorkerBinding } from "@kamski-js/backend";
import {
  createKvPageCacheStore,
  type KvNamespaceLike,
  type PageCacheStoreDeclaration,
} from "@kamski-js/frontend";

export const pageCacheStore: PageCacheStoreDeclaration = (env) =>
  createKvPageCacheStore(requireWorkerBinding<KvNamespaceLike>(env, "PAGE_CACHE", "kv"));
