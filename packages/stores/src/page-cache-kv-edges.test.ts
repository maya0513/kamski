import { describe, expect, it } from "vite-plus/test";
import { createKvPageCacheStore } from "./kv.ts";
import type { KvNamespaceLike } from "@kamski-js/core";
import { fakeKv } from "./fake-kv.test-helpers.ts";
import { cachedPage } from "./page-cache.test-contract.ts";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";

function envelope(title: string, tags: string[]): string {
  return JSON.stringify({ expiresAt: Date.now() + 60_000, tags, value: cachedPage(title) });
}

function tagIndexKeys(raw: string | undefined): string[] {
  return (JSON.parse(raw ?? "{}") as { keys: string[] }).keys;
}

describe("createKvPageCacheStore tag indexes", () => {
  it("keeps exact indexes across overwrites and stale entries", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    await store.set("a", cachedPage("one"), { tags: ["numbers"], ttlMs: 60_000 });
    await store.set("a", cachedPage("one"), { tags: ["numbers"], ttlMs: 60_000 });
    expect(tagIndexKeys(entries.get("page-cache:tag:numbers")?.value)).toEqual(["a"]);
    await store.set("b", cachedPage("two"), { tags: ["numbers"], ttlMs: 60_000 });
    await store.set("a", cachedPage("one"), { tags: ["numbers"], ttlMs: 60_000 });
    expect(tagIndexKeys(entries.get("page-cache:tag:numbers")?.value)).toEqual(["a", "b"]);
    await store.set("a", cachedPage("three"), { tags: ["new"], ttlMs: 60_000 });
    expect(tagIndexKeys(entries.get("page-cache:tag:numbers")?.value)).toEqual(["b"]);
    expect(tagIndexKeys(entries.get("page-cache:tag:new")?.value)).toEqual(["a"]);
    entries.set("page-cache:tag:stale", {
      expirationTtl: undefined,
      value: JSON.stringify(["a", "ghost"]),
    });
    await store.invalidateTags(["stale"]);
    await expect(store.get("a")).resolves.toEqual(cachedPage("three"));
    expect(entries.has("page-cache:tag:stale")).toBe(false);
    await store.set("a", cachedPage("four"), { tags: [], ttlMs: 60_000 });
    expect(entries.has("page-cache:tag:new")).toBe(false);
  });

  it("rebuilds missing, unreadable, and mixed tag indexes from empty", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    await store.set("a", cachedPage("one"), { tags: ["fresh"], ttlMs: 60_000 });
    expect(tagIndexKeys(entries.get("page-cache:tag:fresh")?.value)).toEqual(["a"]);
    entries.set("page-cache:tag:broken", { expirationTtl: undefined, value: "{not json" });
    await store.set("b", cachedPage("two"), { tags: ["broken"], ttlMs: 60_000 });
    expect(tagIndexKeys(entries.get("page-cache:tag:broken")?.value)).toEqual(["b"]);
    entries.set("page-cache:tag:mixed", {
      expirationTtl: undefined,
      value: JSON.stringify([1, "ghost"]),
    });
    await store.set("c", cachedPage("three"), { tags: ["mixed"], ttlMs: 60_000 });
    expect(tagIndexKeys(entries.get("page-cache:tag:mixed")?.value)).toEqual(["c"]);
  });

  it("removes envelopes whose value is not an object", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    entries.set("page-cache:entry:scalar", {
      expirationTtl: undefined,
      value: JSON.stringify({ expiresAt: Date.now() + 60_000, tags: [], value: 42 }),
    });
    entries.set("page-cache:entry:null", {
      expirationTtl: undefined,
      value: JSON.stringify({ expiresAt: Date.now() + 60_000, tags: [], value: null }),
    });
    entries.set("page-cache:entry:badtags", {
      expirationTtl: undefined,
      value: JSON.stringify({
        expiresAt: Date.now() + 60_000,
        tags: "numbers",
        value: cachedPage("x"),
      }),
    });
    entries.set("page-cache:entry:badpage", {
      expirationTtl: undefined,
      value: JSON.stringify({
        expiresAt: Date.now() + 60_000,
        tags: [],
        value: { page: { bodyHtml: 1, islands: [] }, title: "x" },
      }),
    });
    await expect(store.get("scalar")).resolves.toBeUndefined();
    await expect(store.get("null")).resolves.toBeUndefined();
    await expect(store.get("badtags")).resolves.toBeUndefined();
    await expect(store.get("badpage")).resolves.toBeUndefined();
    expect(entries.size).toBe(0);
  });
});

interface GatedKv {
  entries: Map<string, string>;
  kv: KvNamespaceLike;
  release(): void;
}

interface GateOptions {
  deleteKeys?: ReadonlySet<string>;
  firstDeleteKeys?: ReadonlySet<string>;
  putKeys?: ReadonlySet<string>;
}

function gatedKv(options: GateOptions = {}): GatedKv {
  const entries = new Map<string, string>(),
    releases: (() => void)[] = [],
    seenDeletes = new Set<string>(),
    wait = async (): Promise<void> => {
      await new Promise<void>((resolvePromise) => {
        releases.push(resolvePromise);
      });
    },
    shouldGateDelete = (key: string): boolean => {
      if (options.deleteKeys !== undefined) {
        return options.deleteKeys.has(key);
      }
      if (options.firstDeleteKeys?.has(key) === true && !seenDeletes.has(key)) {
        seenDeletes.add(key);
        return true;
      }
      return options.firstDeleteKeys === undefined && options.putKeys === undefined;
    },
    shouldGatePut = (key: string): boolean =>
      options.putKeys === undefined
        ? options.deleteKeys === undefined && options.firstDeleteKeys === undefined
        : options.putKeys.has(key);
  return {
    entries,
    kv: {
      delete: async (key: string): Promise<void> => {
        if (shouldGateDelete(key)) {
          await wait();
        }
        entries.delete(key);
      },
      get: async (key: string): Promise<string | null> => {
        await Promise.resolve();
        return entries.get(key) ?? null;
      },
      put: async (key: string, value: string): Promise<void> => {
        if (shouldGatePut(key)) {
          await wait();
        }
        entries.set(key, value);
      },
    },
    release: (): void => {
      releases.shift()?.();
    },
  };
}

describe("createKvPageCacheStore awaiting kv operations", () => {
  it("does not settle set, overwrite, or invalidate until kv settles", async () => {
    const gated = gatedKv(),
      store = createKvPageCacheStore(gated.kv);
    gated.entries.set("page-cache:entry:a", envelope("one", ["old"]));
    gated.entries.set("page-cache:entry:b", envelope("two", ["old"]));
    gated.entries.set("page-cache:tag:old", JSON.stringify(["a", "b"]));
    const overwriting = store.set("a", cachedPage("three"), { tags: [], ttlMs: 60_000 });
    await expectPending(overwriting);
    gated.release();
    await expectPending(overwriting);
    gated.release();
    await overwriting;
    expect(tagIndexKeys(gated.entries.get("page-cache:tag:old"))).toEqual(["b"]);
    const invalidating = store.invalidateTags(["old"]);
    await expectPending(invalidating);
    gated.release();
    await expectPending(invalidating);
    gated.release();
    await expectPending(invalidating);
    gated.release();
    await expectPending(invalidating);
    gated.release();
    await invalidating;
    expect(gated.entries.has("page-cache:entry:b")).toBe(false);
    expect(gated.entries.has("page-cache:tag:old")).toBe(false);
    const setting = store.set("c", cachedPage("four"), { tags: ["new"], ttlMs: 60_000 });
    await expectPending(setting);
    gated.release();
    await expectPending(setting);
    gated.release();
    await setting;
    expect(tagIndexKeys(gated.entries.get("page-cache:tag:new"))).toEqual(["c"]);
  });

  it("does not settle cleanup deletes until kv settles", async () => {
    const gated = gatedKv(),
      store = createKvPageCacheStore(gated.kv);
    gated.entries.set("page-cache:entry:broken", "{not json");
    const getting = store.get("broken");
    await expectPending(getting);
    gated.release();
    await expect(getting).resolves.toBeUndefined();
    gated.entries.set("page-cache:tag:broken", "{not json");
    const invalidating = store.invalidateTags(["broken"]);
    await expectPending(invalidating);
    gated.release();
    await expectPending(invalidating);
    gated.release();
    await expectPending(invalidating);
    gated.release();
    await expectPending(invalidating);
    gated.release();
    await invalidating;
    expect([...gated.entries.keys()]).toEqual([
      "page-cache:generation-count",
      "page-cache:generation:broken",
    ]);
  });

  it("waits for an operation even when later operations are fast", async () => {
    const cleanup = gatedKv({ firstDeleteKeys: new Set(["page-cache:tag:broken"]) }),
      cleanupStore = createKvPageCacheStore(cleanup.kv);
    cleanup.entries.set("page-cache:tag:broken", "{not json");
    const invalidatingBroken = cleanupStore.invalidateTags(["broken"]);
    await expectPending(invalidatingBroken);
    cleanup.release();
    await invalidatingBroken;
    const emptying = gatedKv({ deleteKeys: new Set(["page-cache:tag:old"]) }),
      emptyingStore = createKvPageCacheStore(emptying.kv);
    emptying.entries.set("page-cache:entry:a", envelope("one", ["old"]));
    emptying.entries.set("page-cache:tag:old", JSON.stringify(["a"]));
    const overwritingEmpty = emptyingStore.set("a", cachedPage("two"), { tags: [], ttlMs: 60_000 });
    await expectPending(overwritingEmpty);
    emptying.release();
    await overwritingEmpty;
    const invalidating = gatedKv({ deleteKeys: new Set(["page-cache:entry:b"]) }),
      invalidatingStore = createKvPageCacheStore(invalidating.kv);
    invalidating.entries.set("page-cache:entry:b", envelope("two", ["old"]));
    invalidating.entries.set("page-cache:tag:old", JSON.stringify(["b"]));
    const invalidatingOld = invalidatingStore.invalidateTags(["old"]);
    await expectPending(invalidatingOld);
    invalidating.release();
    await invalidatingOld;
    const rewriting = gatedKv({ putKeys: new Set(["page-cache:tag:old"]) }),
      rewritingStore = createKvPageCacheStore(rewriting.kv);
    rewriting.entries.set("page-cache:entry:a", envelope("one", ["old"]));
    rewriting.entries.set("page-cache:entry:b", envelope("two", ["old"]));
    rewriting.entries.set("page-cache:tag:old", JSON.stringify(["a", "b"]));
    const overwritingShared = rewritingStore.set("a", cachedPage("three"), {
      tags: [],
      ttlMs: 60_000,
    });
    await expectPending(overwritingShared);
    rewriting.release();
    await overwritingShared;
    expect(tagIndexKeys(rewriting.entries.get("page-cache:tag:old"))).toEqual(["b"]);
  });

  it("waits for the delete that empties a tag index", async () => {
    const gated = gatedKv(),
      store = createKvPageCacheStore(gated.kv);
    gated.entries.set("page-cache:entry:a", envelope("one", ["old"]));
    gated.entries.set("page-cache:tag:old", JSON.stringify(["a"]));
    const overwriting = store.set("a", cachedPage("two"), { tags: [], ttlMs: 60_000 });
    await expectPending(overwriting);
    gated.release();
    await expectPending(overwriting);
    gated.release();
    await overwriting;
    expect(gated.entries.has("page-cache:tag:old")).toBe(false);
  });
});

describe("createKvPageCacheStore generation writes", () => {
  it("waits for the generation bump when later operations are fast", async () => {
    const gated = gatedKv({ putKeys: new Set(["page-cache:generation:old"]) }),
      store = createKvPageCacheStore(gated.kv);
    gated.entries.set("page-cache:entry:b", envelope("two", ["old"]));
    gated.entries.set("page-cache:tag:old", JSON.stringify(["b"]));
    const invalidating = store.invalidateTags(["old"]);
    await expectPending(invalidating);
    gated.release();
    await invalidating;
    expect(gated.entries.get("page-cache:generation:old")).toBe("1");
    expect(gated.entries.has("page-cache:entry:b")).toBe(false);
  });

  it("waits for the cleanup delete of an unreadable generation", async () => {
    const gated = gatedKv({ deleteKeys: new Set(["page-cache:generation:old"]) }),
      store = createKvPageCacheStore(gated.kv);
    gated.entries.set("page-cache:generation:old", "not-a-generation");
    const reading = store.tagGenerations?.(["old"]);
    if (reading === undefined) {
      throw new Error("expected tagGenerations");
    }
    await expectPending(reading);
    gated.release();
    await expect(reading).resolves.toEqual([0]);
    expect(gated.entries.has("page-cache:generation:old")).toBe(false);
  });
});

describe("createKvPageCacheStore stored generations", () => {
  it("keeps a stored zero generation", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    entries.set("page-cache:generation:old", { expirationTtl: undefined, value: "0" });
    await expect(store.tagGenerations?.(["old"])).resolves.toEqual([0]);
    expect(entries.get("page-cache:generation:old")?.value).toBe("0");
  });
});

describe("createKvPageCacheStore tag index expiration", () => {
  it("expires the tag index with the longest-lived indexed entry", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv),
      before = Date.now();
    await store.set("a", cachedPage("one"), { tags: ["numbers"], ttlMs: 60_000 });
    expect(entries.get("page-cache:tag:numbers")?.expirationTtl).toBe(60);
    await store.set("b", cachedPage("two"), { tags: ["numbers"], ttlMs: 3_600_000 });
    expect(entries.get("page-cache:tag:numbers")?.expirationTtl).toBe(3600);
    await store.set("b", cachedPage("two"), { tags: ["numbers"], ttlMs: 60_000 });
    const index = JSON.parse(entries.get("page-cache:tag:numbers")?.value ?? "{}") as {
      expiresAt: number;
      keys: string[];
    };
    expect(index.keys).toEqual(["a", "b"]);
    expect(index.expiresAt).toBeGreaterThanOrEqual(before + 3_600_000);
    expect(entries.get("page-cache:tag:numbers")?.expirationTtl).toBeGreaterThan(3500);
    await store.set("b", cachedPage("two"), { tags: ["numbers"], ttlMs: 7_200_000 });
    expect(tagIndexKeys(entries.get("page-cache:tag:numbers")?.value)).toEqual(["a", "b"]);
    expect(entries.get("page-cache:tag:numbers")?.expirationTtl).toBe(7200);
  });

  it("rewrites a legacy tag index with an expiration when adding an entry", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    entries.set("page-cache:tag:old", {
      expirationTtl: undefined,
      value: JSON.stringify(["ghost"]),
    });
    await store.set("a", cachedPage("one"), { tags: ["old"], ttlMs: 60_000 });
    expect(tagIndexKeys(entries.get("page-cache:tag:old")?.value)).toEqual(["ghost", "a"]);
    expect(entries.get("page-cache:tag:old")?.expirationTtl).toBe(90 * 24 * 3600);
  });

  it("keeps the index expiration when removing a key by overwrite", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    await store.set("a", cachedPage("one"), { tags: ["numbers"], ttlMs: 3_600_000 });
    await store.set("b", cachedPage("two"), { tags: ["numbers"], ttlMs: 60_000 });
    await store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
    expect(tagIndexKeys(entries.get("page-cache:tag:numbers")?.value)).toEqual(["b"]);
    expect(entries.get("page-cache:tag:numbers")?.expirationTtl).toBeGreaterThan(3500);
  });
});

describe("createKvPageCacheStore missing tag index on overwrite", () => {
  it("overwrites an entry whose tag index is already gone", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    entries.set("page-cache:entry:a", {
      expirationTtl: undefined,
      value: envelope("one", ["gone"]),
    });
    await store.set("a", cachedPage("two"), { tags: [], ttlMs: 60_000 });
    await expect(store.get("a")).resolves.toEqual(cachedPage("two"));
    expect(entries.has("page-cache:tag:gone")).toBe(false);
  });
});
