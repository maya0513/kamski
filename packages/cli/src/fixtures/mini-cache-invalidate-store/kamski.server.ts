import { defineServer, mutable } from "@kamski-js/frontend";
import { createMemoryPageCacheStore, type PageCacheStore } from "@kamski-js/stores";

export interface AppCtx {
  counter: { count: number };
}

export function createCtx(): AppCtx {
  return { counter: mutable({ count: 0 }) };
}

const backing = createMemoryPageCacheStore();
const pageCacheStore: PageCacheStore = {
  scope: "process",
  get: (key) => backing.get(key),
  invalidateTags: async () => {
    throw new Error("the declared page cache store refused invalidation");
  },
  set: (key, value, options) => backing.set(key, value, options),
};

export default defineServer<AppCtx>({ createCtx, pageCacheStore });
