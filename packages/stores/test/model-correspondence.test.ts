import { describe, expect, it, vi } from "vite-plus/test";
import { createPageCache } from "../src/page-cache-store.ts";
import { createMemoryRateLimitStore } from "../src/rate-limit-store.ts";

describe("page cache model correspondence", () => {
  it("drives the model actions the implementation performs", async () => {
    vi.resetModules();
    const model = await import("../../../models/page-cache.tla.ts");
    const invariants = [
      model.trackedBounded,
      model.countsBelowScale,
      model.epochBounded,
      model.matchingSnapshotIsFresh,
      model.presentEntryIsFresh,
    ];
    const step = (action: () => void): void => {
      action();
      for (const invariant of invariants) {
        expect(invariant()).toBe(true);
      }
    };
    step(() => {
      model.takeSnapshot();
    });
    step(() => {
      model.storePage(true);
    });
    step(() => {
      model.invalidate("c");
    });
    step(() => {
      model.invalidateBatch("ab");
    });
    step(() => {
      model.storePage(true);
    });
    step(() => {
      model.takeSnapshot();
    });
    step(() => {
      model.storePage(true);
    });
    step(() => {
      model.invalidate("a");
    });
    step(() => {
      model.invalidate("b");
    });
    step(() => {
      model.invalidate("c");
    });
    step(() => {
      model.storePage(false);
    });
  });

  it("matches entry removal and stale snapshot rejection in the cache", () => {
    const cache = createPageCache<string>();
    const snapshot = cache.tagGenerations(["a", "b"]);
    cache.set("page", "v1", { now: 0, tagGenerations: snapshot, tags: ["a", "b"], ttlMs: 1000 });
    cache.invalidateTags(["c"]);
    expect(cache.get("page", 1)).toBe("v1");
    cache.invalidateTags(["a"]);
    expect(cache.get("page", 1)).toBeUndefined();
    const stale = cache.tagGenerations(["a", "b"]);
    cache.invalidateTags(["b"]);
    cache.set("page", "v2", { now: 2, tagGenerations: stale, tags: ["a", "b"], ttlMs: 1000 });
    expect(cache.get("page", 3)).toBeUndefined();
    cache.set("page", "v3", { now: 4, tags: ["a", "b"], ttlMs: 1000 });
    expect(cache.get("page", 5)).toBe("v3");
  });
});

describe("rate limit model correspondence", () => {
  it("drives the model actions the implementation performs", async () => {
    vi.resetModules();
    const model = await import("../../../models/rate-limit.tla.ts");
    const step = (action: () => void): void => {
      action();
      expect(model.decisionMatchesCount()).toBe(true);
      expect(model.expiriesSortedAndBounded()).toBe(true);
    };
    step(() => {
      model.consume();
    });
    step(() => {
      model.consume();
    });
    step(() => {
      model.consume();
    });
    step(() => {
      model.consume();
    });
    step(() => {
      model.peek();
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.consume();
    });
    step(() => {
      model.record();
    });
    step(() => {
      model.reset();
    });
    step(() => {
      model.peek();
    });
  });

  it("matches denial at the limit and expiry at the window edge in the store", async () => {
    const store = createMemoryRateLimitStore();
    const options = { limit: 3, now: 0, windowMs: 3 };
    expect((await store.consume("k", options)).allowed).toBe(true);
    expect((await store.consume("k", options)).allowed).toBe(true);
    expect((await store.consume("k", options)).allowed).toBe(true);
    expect((await store.consume("k", options)).allowed).toBe(false);
    expect((await store.peek("k", options)).allowed).toBe(false);
    expect((await store.consume("k", { ...options, now: 3 })).allowed).toBe(true);
    await store.record("k", { now: 3, windowMs: 3 });
    await store.reset("k");
    expect((await store.peek("k", { ...options, now: 3 })).allowed).toBe(true);
  });
});
