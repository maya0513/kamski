import { describe, expect, it } from "vite-plus/test";
import {
  MAX_PAGE_CACHE_BYTES,
  createPageCache,
  createMemoryPageCacheStore,
  decodeCachedPageRow,
  validateCachedPage,
  type CachedPage,
} from "../src/page-cache-store.ts";
import { assertTagGenerations, tagGenerationEpochOf } from "../src/tag-generations.ts";

function page(title: string, bodyHtml: string, islandPart = ""): CachedPage {
  return {
    meta: undefined,
    page: {
      bodyHtml,
      islands:
        islandPart === ""
          ? []
          : [{ id: 1, name: islandPart, props: islandPart, src: islandPart, trigger: islandPart }],
    },
    title,
  };
}

describe("page cache constants and validation", () => {
  it("fixes the byte cap and accepts epoch zero", () => {
    expect(MAX_PAGE_CACHE_BYTES).toBe(33_554_432);
    expect(tagGenerationEpochOf(0)).toBe(0);
    expect(tagGenerationEpochOf(-1)).toBe(0);
    expect(tagGenerationEpochOf(3)).toBe(3);
  });

  it("names tagGenerations in the error", () => {
    const message =
      "page cache tagGenerations must hold one non-negative integer generation per tag";
    expect(() => {
      assertTagGenerations(["t"], ["x" as unknown as number]);
    }).toThrow(TypeError);
    expect(() => {
      assertTagGenerations(["t"], ["x" as unknown as number]);
    }).toThrow(message);
    expect(() => {
      assertTagGenerations(["t"], [-1]);
    }).toThrow(message);
    expect(() => {
      assertTagGenerations(["t", "u"], [0]);
    }).toThrow(message);
  });

  it("rejects malformed cached pages field by field", () => {
    const valid = page("t", "b");
    expect(validateCachedPage(valid)).toBe(valid);
    expect(validateCachedPage(42)).toBeUndefined();
    expect(validateCachedPage(null)).toBeUndefined();
    expect(validateCachedPage({ page: valid.page, title: 42 })).toBeUndefined();
    expect(validateCachedPage({ page: 42, title: "t" })).toBeUndefined();
    expect(validateCachedPage({ page: null, title: "t" })).toBeUndefined();
    expect(validateCachedPage({ title: "t" })).toBeUndefined();
  });

  it("rejects non-string rows even when they stringify to a page", () => {
    const sneaky = {
      toString: (): string => JSON.stringify(page("t", "b")),
    };
    expect(decodeCachedPageRow(sneaky, Date.now() + 60_000)).toBeUndefined();
    const row = JSON.stringify(page("t", "b"));
    expect(decodeCachedPageRow(row, Date.now() + 60_000)).toMatchObject({
      title: "t",
    });
  });
});

describe("page cache byte accounting", () => {
  it("stores a page that exactly fills the byte budget and no larger", async () => {
    const exact = createMemoryPageCacheStore(60);
    await exact.set("k", page("t".repeat(10), "b".repeat(10), "i".repeat(10)), {
      tags: [],
      ttlMs: 60_000,
    });
    await expect(exact.get("k")).resolves.toMatchObject({ title: "t".repeat(10) });
    const tight = createMemoryPageCacheStore(59);
    await tight.set("k", page("t".repeat(10), "b".repeat(10), "i".repeat(10)), {
      tags: [],
      ttlMs: 60_000,
    });
    await expect(tight.get("k")).resolves.toBeUndefined();
  });

  it("keeps other entries when a same-tag replacement exactly fills the budget", () => {
    const cache = createPageCache<string>(10, 10);
    cache.set("a", "12345", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("b", "123", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("a", "1234567", { now: 0, tags: ["t"], ttlMs: 1000 });
    expect(cache.get("b", 0)).toBe("123");
    expect(cache.get("a", 0)).toBe("1234567");
    cache.set("c", "1", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("b", 0)).toBeUndefined();
    expect(cache.get("c", 0)).toBe("1");
  });

  it("refreshes eviction order on replacement", () => {
    const cache = createPageCache<string>(2, 100);
    cache.set("a", "1", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("b", "2", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("a", "3", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("c", "4", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("b", 0)).toBeUndefined();
    expect(cache.get("a", 0)).toBe("3");
    cache.set("d", "5", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("a", 0)).toBeUndefined();
    expect(cache.get("c", 0)).toBe("4");
    expect(cache.get("d", 0)).toBe("5");
  });

  it("refreshes eviction order on a retagged replacement", () => {
    const cache = createPageCache<string>(2, 100);
    cache.set("a", "1", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("b", "2", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("a", "3", { now: 0, tags: ["u"], ttlMs: 1000 });
    cache.set("c", "4", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("b", 0)).toBeUndefined();
    cache.set("d", "5", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("a", 0)).toBeUndefined();
    expect(cache.get("d", 0)).toBe("5");
  });
});

describe("page cache tag invalidation", () => {
  it("bumps a duplicated tag generation once", () => {
    const cache = createPageCache<string>(10, 100);
    cache.invalidateTags(["t", "t"]);
    expect(cache.tagGenerations(["t"])).toEqual([1]);
    cache.invalidateTags(["t"]);
    expect(cache.tagGenerations(["t"])).toEqual([2]);
  });

  it("does not delete a re-set entry when its old tag is invalidated again", () => {
    const cache = createPageCache<string>(10, 100);
    cache.set("a", "1", { now: 0, tags: ["t", "u"], ttlMs: 1000 });
    cache.invalidateTags(["t"]);
    expect(cache.get("a", 0)).toBeUndefined();
    cache.set("a", "2", { now: 0, tags: ["v"], ttlMs: 1000 });
    cache.invalidateTags(["t"]);
    cache.invalidateTags(["u"]);
    expect(cache.get("a", 0)).toBe("2");
  });

  it("frees the byte budget of invalidated entries", () => {
    const cache = createPageCache<string>(10, 10);
    cache.set("a", "12345678", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.invalidateTags(["t"]);
    cache.set("b", "1234567890", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("b", 0)).toBe("1234567890");
  });

  it("clear empties entries, tags and the byte budget", () => {
    const cache = createPageCache<string>(10, 10);
    cache.set("a", "12345678", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.get("a", 0)).toBeUndefined();
    cache.set("a", "1234567890", { now: 0, tags: ["v"], ttlMs: 1000 });
    cache.invalidateTags(["t"]);
    expect(cache.get("a", 0)).toBe("1234567890");
  });
});

describe("page cache order compaction", () => {
  it("evicts in insertion order after the order log compacts", () => {
    const cache = createPageCache<string>(10_000, 1_000_000);
    for (let i = 0; i < 8193; i += 1) {
      cache.set(`k${i}`, "v", { now: 0, tags: [], ttlMs: 1000 });
    }
    for (let i = 8193; i < 10_000; i += 1) {
      cache.set(`k${i}`, "v", { now: 0, tags: [], ttlMs: 1000 });
    }
    cache.set("new", "v", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("k0", 0)).toBeUndefined();
    expect(cache.get("k8192", 0)).toBe("v");
    expect(cache.get("new", 0)).toBe("v");
  });
});
