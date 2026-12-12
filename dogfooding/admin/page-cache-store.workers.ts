import type { D1DatabaseLike } from "@kamski-js/backend";
import { createD1PageCacheStore, type PageCacheStoreDeclaration } from "@kamski-js/frontend";

export const pageCacheStore: PageCacheStoreDeclaration = (env) => {
  const db =
    typeof env === "object" && env !== null ? (env as { DB?: D1DatabaseLike }).DB : undefined;
  if (db === undefined) {
    throw new Error(
      "the DB d1 binding is missing from the worker env: declare cloudflare.d1Bindings in kamski.config.ts",
    );
  }
  return createD1PageCacheStore(db);
};
