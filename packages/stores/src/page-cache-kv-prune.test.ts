import { describe, expect, it } from "vite-plus/test";
import { createKvPageCacheStore, pruneKvPageCacheStore } from "./kv.ts";
import type { KvNamespaceLike } from "@kamski-js/core";
import { fakeKv } from "./fake-kv.test-helpers.ts";
import { cachedPage } from "./page-cache.test-contract.ts";

function tagIndexKeys(raw: string | undefined): string[] {
  return (JSON.parse(raw ?? "{}") as { keys: string[] }).keys;
}

describe("pruneKvPageCacheStore", () => {
  it("deletes dead indexes, rewrites live ones, and drops old generations", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    await store.set("a", cachedPage("one"), { tags: ["live"], ttlMs: 60_000 });
    entries.set("page-cache:tag:live", {
      expirationTtl: undefined,
      value: JSON.stringify(["a", "ghost"]),
    });
    entries.set("page-cache:tag:dead", {
      expirationTtl: undefined,
      value: JSON.stringify(["ghost"]),
    });
    entries.set("page-cache:tag:broken", { expirationTtl: undefined, value: "{not json" });
    entries.set("page-cache:tag:scalar", { expirationTtl: undefined, value: "42" });
    entries.set("page-cache:tag:badshape", {
      expirationTtl: undefined,
      value: JSON.stringify({ expiresAt: "soon", keys: ["a"] }),
    });
    entries.set("page-cache:tag:baditems", {
      expirationTtl: undefined,
      value: JSON.stringify({ expiresAt: Date.now() + 60_000, keys: [1] }),
    });
    entries.set("page-cache:generation:current", { expirationTtl: undefined, value: "3" });
    entries.set("page-cache:generation:stale", {
      expirationTtl: undefined,
      value: String(2 ** 32 + 1),
    });
    entries.set("page-cache:generation:broken", { expirationTtl: undefined, value: "nope" });
    entries.set("page-cache:generation:negative", { expirationTtl: undefined, value: "-1" });
    await expect(pruneKvPageCacheStore(kv)).resolves.toEqual({
      generationsDeleted: 3,
      tagIndexesDeleted: 5,
      tagIndexesRewritten: 1,
    });
    expect(tagIndexKeys(entries.get("page-cache:tag:live")?.value)).toEqual(["a"]);
    expect(entries.get("page-cache:tag:live")?.expirationTtl).toBe(60);
    expect(entries.has("page-cache:tag:dead")).toBe(false);
    expect(entries.get("page-cache:generation:current")?.value).toBe("3");
    expect(entries.has("page-cache:generation:stale")).toBe(false);
  });

  it("leaves an exact live index untouched and follows list cursors", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    await store.set("a", cachedPage("one"), { tags: ["one"], ttlMs: 60_000 });
    await store.set("b", cachedPage("two"), { tags: ["two"], ttlMs: 60_000 });
    const before = entries.get("page-cache:tag:one")?.value,
      paging: KvNamespaceLike = {
        ...kv,
        list: async (options) => kv.list?.({ ...options, limit: 1 }) as never,
      };
    await expect(pruneKvPageCacheStore(paging)).resolves.toEqual({
      generationsDeleted: 0,
      tagIndexesDeleted: 0,
      tagIndexesRewritten: 0,
    });
    expect(entries.get("page-cache:tag:one")?.value).toBe(before);
  });

  it("requires a namespace with list", async () => {
    const { kv } = fakeKv(),
      { list: _list, ...withoutList } = kv;
    await expect(pruneKvPageCacheStore(withoutList)).rejects.toThrow(
      "pruning the kv page cache store requires a kv namespace with list()",
    );
  });
});

describe("pruneKvPageCacheStore vanished keys", () => {
  it("skips keys that vanish between listing and reading", async () => {
    const { kv } = fakeKv(),
      vanishing: KvNamespaceLike = {
        ...kv,
        list: async (options) =>
          options?.prefix?.endsWith("tag:") === true
            ? { keys: [{ name: "page-cache:tag:gone" }], list_complete: true }
            : { keys: [{ name: "page-cache:generation:gone" }], list_complete: true },
      };
    await expect(pruneKvPageCacheStore(vanishing)).resolves.toEqual({
      generationsDeleted: 0,
      tagIndexesDeleted: 0,
      tagIndexesRewritten: 0,
    });
  });
});
