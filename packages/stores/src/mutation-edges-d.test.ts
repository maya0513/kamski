import { describe, expect, it, vi } from "vite-plus/test";
import type { KvNamespaceLike } from "@kamski-js/core";
import { createKvPageCacheStore, pruneKvPageCacheStore } from "./page-cache-store-kv.ts";
import type { CachedPage } from "./page-cache-store.ts";
import { fakeKv } from "./fake-kv.test-helpers.ts";

function generationValue(key: string): string | null {
  return key.includes("generation:") ? "1.5" : null;
}

const page: CachedPage = {
  meta: undefined,
  page: { bodyHtml: "b", islands: [] },
  title: "t",
};

function envelope(tags: string[], expiresAt: number): string {
  return JSON.stringify({ expiresAt, tags, value: page });
}

describe("kv page cache counters and generations", () => {
  it("keeps a zero counter and deletes a negative generation", async () => {
    const { kv, entries } = fakeKv();
    entries.set("page-cache:generation-epoch", { expirationTtl: undefined, value: "0" });
    entries.set("page-cache:generation:t", { expirationTtl: undefined, value: "-5" });
    const store = createKvPageCacheStore(kv);
    await expect(store.tagGenerations?.(["t"])).resolves.toEqual([0]);
    expect(entries.has("page-cache:generation-epoch")).toBe(true);
    expect(entries.has("page-cache:generation:t")).toBe(false);
  });

  it("reads the epoch from its named key", async () => {
    const { kv, entries } = fakeKv();
    entries.set("page-cache:generation-epoch", { expirationTtl: undefined, value: "2" });
    entries.set("page-cache:generation:t", {
      expirationTtl: undefined,
      value: String(2 * 2 ** 32 + 5),
    });
    const store = createKvPageCacheStore(kv);
    await expect(store.tagGenerations?.(["t"])).resolves.toEqual([2 * 2 ** 32 + 5]);
  });

  it("propagates counter cleanup and epoch write failures", async () => {
    const { kv, entries } = fakeKv();
    entries.set("page-cache:generation-epoch", { expirationTtl: undefined, value: "-1" });
    const failingDelete: KvNamespaceLike = {
      ...kv,
      delete: async (): Promise<void> => {
        throw new Error("kv delete failed");
      },
    };
    await expect(createKvPageCacheStore(failingDelete).tagGenerations?.(["t"])).rejects.toThrow(
      "kv delete failed",
    );

    const second = fakeKv();
    second.entries.set("page-cache:generation-count", {
      expirationTtl: undefined,
      value: "4096",
    });
    const failingEpochPut: KvNamespaceLike = {
      ...second.kv,
      put: async (key, value, options): Promise<void> => {
        if (key.endsWith("generation-epoch") || key.endsWith("generation-count")) {
          throw new Error("kv put failed");
        }
        await second.kv.put(key, value, options);
      },
    };
    await expect(createKvPageCacheStore(failingEpochPut).invalidateTags(["t"])).rejects.toThrow(
      "kv put failed",
    );
  });
});

describe("kv page cache tag indexes", () => {
  it("writes exactly the entry key into a fresh tag index", async () => {
    const { kv, entries } = fakeKv();
    const store = createKvPageCacheStore(kv);
    await store.set("k", page, { tags: ["t"], ttlMs: 60_000 });
    const index = JSON.parse(entries.get("page-cache:tag:t")?.value ?? "{}") as {
      keys: string[];
    };
    expect(index.keys).toEqual(["k"]);
  });

  it("does not rewrite an unchanged tag index", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const { kv } = fakeKv();
      let tagPuts = 0;
      const counting: KvNamespaceLike = {
        ...kv,
        put: async (key, value, options): Promise<void> => {
          if (key.includes(":tag:")) {
            tagPuts += 1;
          }
          await kv.put(key, value, options);
        },
      };
      const store = createKvPageCacheStore(counting);
      await store.set("k", page, { tags: ["t"], ttlMs: 60_000 });
      expect(tagPuts).toBe(1);
      await store.set("k", page, { tags: ["t"], ttlMs: 60_000 });
      expect(tagPuts).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rewrites a legacy tag index in object form on set", async () => {
    const { kv, entries } = fakeKv();
    entries.set("page-cache:entry:k", {
      expirationTtl: undefined,
      value: envelope(["t"], Date.now() + 60_000),
    });
    entries.set("page-cache:tag:t", { expirationTtl: undefined, value: JSON.stringify(["k"]) });
    const store = createKvPageCacheStore(kv);
    await store.set("k", page, { tags: ["t"], ttlMs: 60_000 });
    const raw = entries.get("page-cache:tag:t")?.value ?? "";
    expect(JSON.parse(raw)).toMatchObject({ keys: ["k"] });
  });

  it("answers undefined for a null envelope instead of throwing", async () => {
    const { kv, entries } = fakeKv();
    entries.set("page-cache:entry:k", { expirationTtl: undefined, value: "null" });
    const store = createKvPageCacheStore(kv);
    await expect(store.get("k")).resolves.toBeUndefined();
  });
});

describe("kv page cache prune indexes", () => {
  it("deletes a tag index whose keys are all dead", async () => {
    const { kv, entries } = fakeKv();
    entries.set("page-cache:tag:t", {
      expirationTtl: undefined,
      value: JSON.stringify({ expiresAt: Date.now() + 60_000, keys: ["dead"] }),
    });
    const result = await pruneKvPageCacheStore(kv);
    expect(result.tagIndexesDeleted).toBe(1);
    expect(result.tagIndexesRewritten).toBe(0);
    expect(entries.has("page-cache:tag:t")).toBe(false);
  });

  it("rewrites an index with dead keys even when expiry already matches", async () => {
    const { kv, entries } = fakeKv();
    const expiresAt = Date.now() + 60_000;
    entries.set("page-cache:entry:k", {
      expirationTtl: undefined,
      value: envelope(["t"], expiresAt),
    });
    entries.set("page-cache:tag:t", {
      expirationTtl: undefined,
      value: JSON.stringify({ expiresAt, keys: ["k", "dead"] }),
    });
    const result = await pruneKvPageCacheStore(kv);
    expect(result.tagIndexesRewritten).toBe(1);
    expect(JSON.parse(entries.get("page-cache:tag:t")?.value ?? "{}")).toMatchObject({
      keys: ["k"],
    });
  });

  it("rewrites an index whose expiry lags the live envelope", async () => {
    const { kv, entries } = fakeKv();
    const expiresAt = Date.now() + 120_000;
    entries.set("page-cache:entry:k", {
      expirationTtl: undefined,
      value: envelope(["t"], expiresAt),
    });
    entries.set("page-cache:tag:t", {
      expirationTtl: undefined,
      value: JSON.stringify({ expiresAt: expiresAt - 60_000, keys: ["k"] }),
    });
    const result = await pruneKvPageCacheStore(kv);
    expect(result.tagIndexesRewritten).toBe(1);
    expect(JSON.parse(entries.get("page-cache:tag:t")?.value ?? "{}")).toMatchObject({
      expiresAt,
    });
  });

  it("deletes malformed indexes and generations, including mixed key types", async () => {
    const { kv, entries } = fakeKv();
    entries.set("page-cache:tag:null", { expirationTtl: undefined, value: "null" });
    entries.set("page-cache:tag:mixed", {
      expirationTtl: undefined,
      value: JSON.stringify({ expiresAt: Date.now() + 60_000, keys: ["k", 42] }),
    });
    entries.set("page-cache:generation:frac", { expirationTtl: undefined, value: "1.5" });
    const result = await pruneKvPageCacheStore(kv);
    expect(result.tagIndexesDeleted).toBe(2);
    expect(result.generationsDeleted).toBe(1);
    expect(entries.size).toBe(0);
  });
});

describe("kv page cache prune failures", () => {
  it("propagates prune delete and rewrite failures", async () => {
    const first = fakeKv();
    first.entries.set("page-cache:tag:t", { expirationTtl: undefined, value: "not json" });
    const failingDelete: KvNamespaceLike = {
      ...first.kv,
      delete: async (): Promise<void> => {
        throw new Error("kv delete failed");
      },
    };
    await expect(pruneKvPageCacheStore(failingDelete)).rejects.toThrow("kv delete failed");

    const second = fakeKv();
    const expiresAt = Date.now() + 60_000;
    second.entries.set("page-cache:entry:k", {
      expirationTtl: undefined,
      value: envelope(["t"], expiresAt),
    });
    second.entries.set("page-cache:tag:t", {
      expirationTtl: undefined,
      value: JSON.stringify({ expiresAt, keys: ["k", "dead"] }),
    });
    const failingPut: KvNamespaceLike = {
      ...second.kv,
      put: async (): Promise<void> => {
        throw new Error("kv put failed");
      },
    };
    await expect(pruneKvPageCacheStore(failingPut)).rejects.toThrow("kv put failed");

    const third = fakeKv();
    third.entries.set("page-cache:generation:t", { expirationTtl: undefined, value: "1.5" });
    const failingGenerationDelete: KvNamespaceLike = {
      ...third.kv,
      delete: async (): Promise<void> => {
        throw new Error("kv delete failed");
      },
    };
    await expect(pruneKvPageCacheStore(failingGenerationDelete)).rejects.toThrow(
      "kv delete failed",
    );
  });

  it("follows list pagination and stops when complete", async () => {
    const deleted: string[] = [];
    let listCalls = 0;
    const kv: KvNamespaceLike = {
      delete: async (key): Promise<void> => {
        deleted.push(key);
      },
      get: async (key): Promise<string | null> =>
        key.endsWith("generation-epoch") ? "1" : generationValue(key),
      list: async (options) => {
        listCalls += 1;
        if (options?.prefix?.includes("tag:") === true) {
          return { cursor: undefined, keys: [], list_complete: true };
        }
        if (options?.cursor === undefined) {
          return {
            cursor: "next",
            keys: [{ name: "page-cache:generation:a" }],
            list_complete: false,
          };
        }
        return {
          cursor: "still-here",
          keys: [{ name: "page-cache:generation:b" }],
          list_complete: true,
        };
      },
      put: async (): Promise<void> => undefined,
    };
    const result = await pruneKvPageCacheStore(kv);
    expect(result.generationsDeleted).toBe(2);
    expect(deleted).toEqual(["page-cache:generation:a", "page-cache:generation:b"]);
    expect(listCalls).toBe(3);
  });

  it("does not count a generation that vanished before reading", async () => {
    const kv: KvNamespaceLike = {
      delete: async (): Promise<void> => undefined,
      get: async (key): Promise<string | null> => (key.endsWith("generation-epoch") ? "1" : null),
      list: async (options) =>
        options?.prefix?.includes("tag:") === true
          ? { cursor: undefined, keys: [], list_complete: true }
          : {
              cursor: undefined,
              keys: [{ name: "page-cache:generation:gone" }],
              list_complete: true,
            },
      put: async (): Promise<void> => undefined,
    };
    const result = await pruneKvPageCacheStore(kv);
    expect(result.generationsDeleted).toBe(0);
  });
});
