import { describe, expect, it } from "vite-plus/test";
import { createMemoryPageCacheStore } from "../src/index.ts";
import {
  assertPageCacheStoreDeclaration,
  createPageCache,
  resolvePageCacheStore,
} from "../src/internal.ts";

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
  });

  it("rejects a non-positive byte bound", () => {
    expect(() => createPageCache(0)).toThrow("maxEntries must be a positive integer");
    expect(() => createPageCache(10, 0)).toThrow("maxBytes must be a positive integer");
  });
});
