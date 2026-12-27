import { describe, expect, it } from "vite-plus/test";
import { createMemoryPageCacheStore } from "./index.ts";
import {
  assertPageCacheStoreDeclaration,
  createPageCache,
  resolvePageCacheStore,
} from "./internal.ts";

describe("page cache store declaration", () => {
  it("accepts a store and a function returning one", () => {
    const store = createMemoryPageCacheStore();
    expect(() => {
      assertPageCacheStoreDeclaration(store);
    }).not.toThrow();
    expect(() => {
      assertPageCacheStoreDeclaration(() => store);
    }).not.toThrow();
    expect(resolvePageCacheStore(store, {})).toBe(store);
    expect(resolvePageCacheStore((env: unknown) => (env === null ? store : store), null)).toBe(
      store,
    );
  });

  it("rejects other declarations and resolutions", () => {
    expect(() => {
      assertPageCacheStoreDeclaration(null);
    }).toThrow("pageCacheStore must be");
    expect(() => {
      assertPageCacheStoreDeclaration({ get: () => null });
    }).toThrow("pageCacheStore must be");
    expect(() => resolvePageCacheStore(() => null, {})).toThrow("must resolve to");
    const functionStore = Object.assign(() => {}, createMemoryPageCacheStore());
    expect(() => resolvePageCacheStore(() => functionStore, {})).toThrow("must resolve to");
    expect(() => {
      assertPageCacheStoreDeclaration("store");
    }).toThrow("pageCacheStore must be");
    expect(() => {
      assertPageCacheStoreDeclaration(42);
    }).toThrow("pageCacheStore must be");
  });

  it("rejects a non-positive byte bound", () => {
    expect(() => createPageCache(0)).toThrow("maxEntries must be a positive integer");
    expect(() => createPageCache(10, 0)).toThrow("maxBytes must be a positive integer");
  });
});
