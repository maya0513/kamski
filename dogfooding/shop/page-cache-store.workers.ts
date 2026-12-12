import {
  createKvPageCacheStore,
  type KvNamespaceLike,
  type PageCacheStoreDeclaration,
} from "@kamski-js/frontend";

export const pageCacheStore: PageCacheStoreDeclaration = (env) => {
  const kv =
    typeof env === "object" && env !== null
      ? (env as { PAGE_CACHE?: KvNamespaceLike }).PAGE_CACHE
      : undefined;
  if (kv === undefined) {
    throw new Error(
      "the PAGE_CACHE kv binding is missing from the worker env: declare cloudflare.kvBindings in kamski.config.ts",
    );
  }
  return createKvPageCacheStore(kv);
};
