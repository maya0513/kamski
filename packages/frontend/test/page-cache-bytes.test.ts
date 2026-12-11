import { describe, expect, it } from "vite-plus/test";
import { createMemoryPageCacheStore, PageCache } from "../src/routing/page-cache.ts";

describe("PageCache byte budget", () => {
  it("evicts oldest entries to stay within the byte budget", () => {
    const cache = new PageCache<string>(1000, 9);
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
    const cache = new PageCache<string>(1000, 4);
    cache.set("a", "123", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("a", "12345", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("a", 0)).toBeUndefined();
    expect(cache.size).toBe(0);
    const numbers = new PageCache<number>(1000, 4);
    numbers.set("n", 42, { now: 0, tags: [], ttlMs: 1000 });
    expect(numbers.get("n", 0)).toBe(42);
    expect(() => new PageCache(1000, 0)).toThrow("maxBytes must be a positive integer");
    expect(() => new PageCache(1000, 1.5)).toThrow("maxBytes must be a positive integer");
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
