import { describe, expect, it } from "vite-plus/test";
import { createMemoryPageCacheStore } from "../src/index.ts";
import { createPageCache } from "../src/internal.ts";

describe("PageCache byte budget", () => {
  it("evicts oldest entries to stay within the byte budget", () => {
    const cache = createPageCache<string>(1000, 9);
    cache.set("a", "12345", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("b", "12345", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("a", 0)).toBeUndefined();
    expect(cache.get("b", 0)).toBe("12345");
    cache.invalidateTags(["t"]);
    cache.set("c", "1234", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("b", 0)).toBe("12345");
    expect(cache.get("c", 0)).toBe("1234");
    cache.clear();
    cache.set("d", "123456789", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("d", 0)).toBe("123456789");
  });

  it("does not cache oversized values and drops a replaced entry", () => {
    const cache = createPageCache<string>(1000, 4);
    cache.set("a", "123", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("a", "12345", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("a", 0)).toBeUndefined();
    expect(cache.size).toBe(0);
    const numbers = createPageCache<number>(1000, 4);
    numbers.set("n", 42, { now: 0, tags: [], ttlMs: 1000 });
    expect(numbers.get("n", 0)).toBe(42);
    expect(() => createPageCache(1000, 0)).toThrow("maxBytes must be a positive integer");
    expect(() => createPageCache(1000, 1.5)).toThrow("maxBytes must be a positive integer");
  });

  it("bounds the memory store by estimated page bytes", async () => {
    const store = createMemoryPageCacheStore(64),
      small = {
        meta: undefined,
        page: { bodyHtml: "<p>x</p>", islands: [] },
        title: "t",
      },
      withIslandAndMeta = {
        meta: { description: "d".repeat(40) },
        page: {
          bodyHtml: "<p>x</p>",
          islands: [
            { id: 0, name: "Badge", props: "{}", src: "/assets/islands/Badge.js", trigger: "load" },
          ],
        },
        title: "t",
      };
    await store.set("small", small, { tags: [], ttlMs: 60_000 });
    expect(await store.get("small")).toEqual(small);
    await store.set("big", withIslandAndMeta, { tags: [], ttlMs: 60_000 });
    expect(await store.get("big")).toBeUndefined();
  });
});

describe("PageCache overwrite accounting", () => {
  it("evicts other entries when a same-tag overwrite outgrows the budget", () => {
    const cache = createPageCache<string>(1000, 10);
    cache.set("a", "12345", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("b", "12345", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("a", "123456", { now: 0, tags: ["t"], ttlMs: 1000 });
    expect(cache.get("a", 0)).toBe("123456");
    expect(cache.get("b", 0)).toBeUndefined();
  });

  it("tracks the byte total across a same-tag overwrite", () => {
    const cache = createPageCache<string>(1000, 10);
    cache.set("a", "12345", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("b", "12345", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("a", "123", { now: 0, tags: ["t"], ttlMs: 1000 });
    expect(cache.get("a", 0)).toBe("123");
    cache.set("c", "12", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("a", 0)).toBe("123");
    expect(cache.get("b", 0)).toBe("12345");
    expect(cache.get("c", 0)).toBe("12");
  });

  it("drops a former co-tag when an overwrite narrows the tag list", () => {
    const cache = createPageCache<string>();
    cache.set("a", "1", { now: 0, tags: ["numbers", "other"], ttlMs: 1000 });
    cache.set("a", "2", { now: 0, tags: ["numbers"], ttlMs: 1000 });
    cache.invalidateTags(["other"]);
    expect(cache.get("a", 10)).toBe("2");
    cache.invalidateTags(["numbers"]);
    expect(cache.get("a", 10)).toBeUndefined();
  });

  it("keeps untagged entries through unrelated invalidations", () => {
    const cache = createPageCache<string>();
    cache.set("a", "1", { now: 0, tags: [], ttlMs: 1000 });
    cache.invalidateTags(["Stryker was here!"]);
    expect(cache.get("a", 10)).toBe("1");
  });

  it("counts a duplicated tag in one invalidation once", () => {
    const cache = createPageCache<string>();
    cache.set("a", "1", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.invalidateTags(["t", "t"]);
    expect(cache.tagGenerations(["t"])).toEqual([1]);
  });
});

describe("PageCache eviction order", () => {
  it("treats a same-tag overwrite as newest and keeps evicting the oldest", () => {
    const cache = createPageCache<string>(3);
    cache.set("a", "1", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("b", "2", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("c", "3", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("a", "1", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("d", "4", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("b", 0)).toBeUndefined();
    expect(cache.get("a", 0)).toBe("1");
    expect(cache.get("c", 0)).toBe("3");
    expect(cache.get("d", 0)).toBe("4");
  });

  it("keeps eviction order across long churn", () => {
    const cache = createPageCache<string>(10);
    for (let index = 0; index < 3000; index += 1) {
      cache.set(`key-${index}`, "v", { now: 0, tags: [], ttlMs: 1000 });
    }
    expect(cache.size).toBe(10);
    expect(cache.get("key-2989", 0)).toBeUndefined();
    expect(cache.get("key-2990", 0)).toBe("v");
    expect(cache.get("key-2999", 0)).toBe("v");
    cache.set("key-2990", "w", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("key-3000", "v", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("key-2991", 0)).toBeUndefined();
    expect(cache.get("key-2990", 0)).toBe("w");
  });

  it("keeps eviction order across repeated overwrites of one key", () => {
    const cache = createPageCache<string>(2);
    cache.set("a", "1", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("b", "2", { now: 0, tags: [], ttlMs: 1000 });
    for (let index = 0; index < 9000; index += 1) {
      cache.set("a", "1", { now: 0, tags: ["t"], ttlMs: 1000 });
    }
    cache.set("c", "3", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("b", 0)).toBeUndefined();
    expect(cache.get("a", 0)).toBe("1");
    expect(cache.get("c", 0)).toBe("3");
  });
});

describe("PageCache tag replacement on overwrite", () => {
  it("indexes a widened tag list on overwrite", () => {
    const cache = createPageCache<string>();
    cache.set("a", "1", { now: 0, tags: ["numbers"], ttlMs: 1000 });
    cache.set("a", "2", { now: 0, tags: ["numbers", "other"], ttlMs: 1000 });
    cache.invalidateTags(["other"]);
    expect(cache.get("a", 10)).toBeUndefined();
  });

  it("indexes a replaced co-tag on overwrite", () => {
    const cache = createPageCache<string>();
    cache.set("a", "1", { now: 0, tags: ["numbers", "other"], ttlMs: 1000 });
    cache.set("a", "2", { now: 0, tags: ["numbers", "extra"], ttlMs: 1000 });
    cache.invalidateTags(["other"]);
    expect(cache.get("a", 10)).toBe("2");
    cache.invalidateTags(["extra"]);
    expect(cache.get("a", 10)).toBeUndefined();
  });

  it("indexes tags added to a formerly untagged entry", () => {
    const cache = createPageCache<string>();
    cache.set("a", "1", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("a", "2", { now: 0, tags: ["Stryker was here!"], ttlMs: 1000 });
    cache.invalidateTags(["Stryker was here!"]);
    expect(cache.get("a", 10)).toBeUndefined();
  });
});
