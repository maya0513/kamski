import { describe, expect, it } from "vite-plus/test";
import type { KvNamespaceLike } from "@kamski-js/core";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { createGate, gatedDb } from "./d1.test-helpers.ts";
import { fakeKv } from "./fake-kv.test-helpers.ts";
import { cachedPage } from "./page-cache.test-contract.ts";
import { createD1PageCacheStore } from "./page-cache-store-d1.ts";
import { createKvPageCacheStore, pruneKvPageCacheStore } from "./page-cache-store-kv.ts";
import { createStoreValueCodec } from "./store-encryption.ts";

const SCALE = 4_294_967_296;
const KEY = "0123456789abcdef0123456789abcdef";

function seed(
  entries: Map<string, { expirationTtl: number | undefined; value: string }>,
  name: string,
  value: string,
): void {
  entries.set(name, { expirationTtl: undefined, value });
}

function envelope(expiresAt: number, tags: unknown, value: unknown): string {
  return JSON.stringify({ expiresAt, tags, value });
}

describe("pruneKvPageCacheStore survivor edges", () => {
  it("lists without a cursor property on the first page", async () => {
    const { kv } = fakeKv();
    const calls: unknown[] = [];
    const recording: KvNamespaceLike = {
      ...kv,
      list: async (options) => {
        calls.push(options);
        const result = await kv.list?.(options);
        if (result === undefined) {
          throw new Error("fake kv list is missing");
        }
        return result;
      },
    };
    await pruneKvPageCacheStore(recording);
    expect(calls[0]).toEqual({ prefix: "page-cache:tag:" });
    expect(Object.hasOwn(calls[0] as object, "cursor")).toBe(false);
  });

  it("deletes a tag index whose only entry does not decode as a page", async () => {
    const { entries, kv } = fakeKv();
    seed(entries, "page-cache:entry:a", envelope(Date.now() + 60_000, ["t"], { bogus: true }));
    seed(
      entries,
      "page-cache:tag:t",
      JSON.stringify({ expiresAt: Date.now() + 60_000, keys: ["a"] }),
    );
    await expect(pruneKvPageCacheStore(kv)).resolves.toMatchObject({ tagIndexesDeleted: 1 });
    expect(entries.has("page-cache:tag:t")).toBe(false);
  });

  it("does not settle pruning until the dead index delete settles", async () => {
    const { entries, kv } = fakeKv();
    seed(entries, "page-cache:tag:t", JSON.stringify({ expiresAt: 1, keys: ["ghost"] }));
    const gate = Promise.withResolvers<undefined>();
    let armed = true;
    const gated: KvNamespaceLike = {
      ...kv,
      delete: async (key: string) => {
        if (armed && key === "page-cache:tag:t") {
          armed = false;
          await gate.promise;
        }
        await kv.delete(key);
      },
    };
    const pruning = pruneKvPageCacheStore(gated);
    await expectPending(pruning);
    gate.resolve(undefined);
    await expect(pruning).resolves.toMatchObject({ tagIndexesDeleted: 1 });
  });

  it("keeps an index whose expiry is the latest live entry expiry", async () => {
    const { entries, kv } = fakeKv();
    const soon = Date.now() + 60_000,
      later = Date.now() + 120_000;
    seed(entries, "page-cache:entry:a", envelope(soon, ["t"], cachedPage("one")));
    seed(entries, "page-cache:entry:b", envelope(later, ["t"], cachedPage("two")));
    seed(entries, "page-cache:tag:t", JSON.stringify({ expiresAt: later, keys: ["a", "b"] }));
    await expect(pruneKvPageCacheStore(kv)).resolves.toMatchObject({ tagIndexesRewritten: 0 });
  });

  it.each([
    ["x", String(SCALE), 1],
    ["-1", "-5", 1],
    ["1", String(SCALE), 0],
    ["1", String(2 * SCALE), 1],
    [undefined, "05", 1],
    ["1.5", "5", 0],
  ])("prunes generations for epoch %s and value %s", async (epoch, value, deleted) => {
    const { entries, kv } = fakeKv();
    if (epoch !== undefined) {
      seed(entries, "page-cache:generation-epoch", epoch);
    }
    seed(entries, "page-cache:generation:t", value);
    await expect(pruneKvPageCacheStore(kv)).resolves.toMatchObject({
      generationsDeleted: deleted,
    });
  });
});

describe("kv page cache survivor edges", () => {
  it("rejects an entry envelope with a non-string tag", async () => {
    const { entries, kv } = fakeKv();
    seed(entries, "page-cache:entry:a", envelope(Date.now() + 60_000, [1], cachedPage("one")));
    const store = createKvPageCacheStore(kv);
    await expect(store.get("a")).resolves.toBeUndefined();
    expect(entries.has("page-cache:entry:a")).toBe(false);
  });

  it("reports the epoch base for a generation at the next epoch boundary", async () => {
    const { entries, kv } = fakeKv();
    seed(entries, "page-cache:generation-epoch", "1");
    seed(entries, "page-cache:generation:t", String(2 * SCALE));
    const store = createKvPageCacheStore(kv);
    await expect(store.tagGenerations?.(["t"])).resolves.toEqual([SCALE]);
  });

  it("bumps from the epoch base when the stored generation is out of range", async () => {
    const { entries, kv } = fakeKv();
    seed(entries, "page-cache:generation-epoch", "1");
    seed(entries, "page-cache:generation:t", String(2 * SCALE));
    const store = createKvPageCacheStore(kv);
    await store.invalidateTags(["t"]);
    expect(entries.get("page-cache:generation-epoch")?.value).toBe("1");
    expect(entries.get("page-cache:generation:t")?.value).toBe(String(SCALE + 1));
  });

  it("writes the reset generation with a ninety day ttl", async () => {
    const { entries, kv } = fakeKv();
    seed(entries, "page-cache:generation:t", String(SCALE - 1));
    const store = createKvPageCacheStore(kv);
    await store.invalidateTags(["t"]);
    expect(entries.get("page-cache:generation:t")).toEqual({
      expirationTtl: 7_776_000,
      value: String(SCALE + 1),
    });
  });

  it("does not settle invalidation until the reset generation put settles", async () => {
    const { entries, kv } = fakeKv();
    seed(entries, "page-cache:generation:t", String(SCALE - 1));
    const gate = Promise.withResolvers<undefined>();
    let armed = true;
    const gated: KvNamespaceLike = {
      ...kv,
      put: async (key, value, options) => {
        if (armed && key === "page-cache:generation:t") {
          armed = false;
          await gate.promise;
        }
        await kv.put(key, value, options);
      },
    };
    const store = createKvPageCacheStore(gated);
    const invalidating = store.invalidateTags(["t"]);
    await expectPending(invalidating);
    gate.resolve(undefined);
    await invalidating;
  });

  it("treats a negative epoch counter as zero and leaves it in place on bump", async () => {
    const { entries, kv } = fakeKv();
    seed(entries, "page-cache:generation-epoch", "-1");
    const store = createKvPageCacheStore(kv);
    await store.invalidateTags(["t"]);
    expect(entries.get("page-cache:generation-epoch")?.value).toBe("-1");
    expect(entries.get("page-cache:generation:t")?.value).toBe("1");
  });

  it("treats a non-canonical epoch counter as zero", async () => {
    const { entries, kv } = fakeKv();
    seed(entries, "page-cache:generation-epoch", "05");
    const store = createKvPageCacheStore(kv);
    await expect(store.tagGenerations?.(["t"])).resolves.toEqual([0]);
  });

  it("treats a negative generation count as zero on bump", async () => {
    const { entries, kv } = fakeKv();
    seed(entries, "page-cache:generation-count", "-1");
    const store = createKvPageCacheStore(kv);
    await store.invalidateTags(["t"]);
    expect(entries.get("page-cache:generation-count")?.value).toBe("1");
  });

  it("deletes the old tag index when a key moves to other tags", async () => {
    const { entries, kv } = fakeKv();
    const store = createKvPageCacheStore(kv);
    await store.set("a", cachedPage("one"), { tags: ["old"], ttlMs: 60_000 });
    await store.set("a", cachedPage("one"), { tags: ["new"], ttlMs: 60_000 });
    expect(entries.has("page-cache:tag:old")).toBe(false);
    expect(entries.has("page-cache:tag:new")).toBe(true);
  });

  it("does not settle invalidation until the tag index delete settles", async () => {
    const { kv } = fakeKv();
    const gate = Promise.withResolvers<undefined>();
    let armed = false;
    const gated: KvNamespaceLike = {
      ...kv,
      delete: async (key: string) => {
        if (armed && key === "page-cache:tag:t") {
          armed = false;
          await gate.promise;
        }
        await kv.delete(key);
      },
    };
    const store = createKvPageCacheStore(gated);
    await store.set("a", cachedPage("one"), { tags: ["t"], ttlMs: 60_000 });
    armed = true;
    const invalidating = store.invalidateTags(["t"]);
    await expectPending(invalidating);
    gate.resolve(undefined);
    await invalidating;
  });

  it("does not settle set until the entry put settles", async () => {
    const { kv } = fakeKv();
    const gate = Promise.withResolvers<undefined>();
    let armed = true;
    const gated: KvNamespaceLike = {
      ...kv,
      put: async (key, value, options) => {
        if (armed && key === "page-cache:entry:a") {
          armed = false;
          await gate.promise;
        }
        await kv.put(key, value, options);
      },
    };
    const store = createKvPageCacheStore(gated);
    const setting = store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
    await expectPending(setting);
    gate.resolve(undefined);
    await setting;
  });

  it("decodes a value encrypted under the page-cache kind", async () => {
    const { entries, kv } = fakeKv();
    const codec = createStoreValueCodec({ key: KEY }, "page-cache");
    const encoded = await codec.encode(JSON.stringify(cachedPage("one")), "a");
    seed(entries, "page-cache:entry:a", envelope(Date.now() + 60_000, [], encoded));
    const store = createKvPageCacheStore(kv, { encryption: { key: KEY } });
    await expect(store.get("a")).resolves.toEqual(cachedPage("one"));
  });
});

describe("d1 page cache survivor edges", () => {
  it("decodes a value encrypted under the page-cache kind", async () => {
    const compat = createD1Compat();
    const store = createD1PageCacheStore(compat.db, { encryption: { key: KEY } });
    await store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
    const codec = createStoreValueCodec({ key: KEY }, "page-cache");
    const encoded = await codec.encode(JSON.stringify(cachedPage("two")), "a");
    compat.raw.prepare("UPDATE page_cache SET value = ? WHERE key = ?").run(encoded, "a");
    await expect(store.get("a")).resolves.toEqual(cachedPage("two"));
    compat.close();
  });

  it("does not settle invalidation until the delete batch settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [];
    let batches = 0;
    const store = createD1PageCacheStore(
      gatedDb({
        compat,
        gate,
        gateBatch: (sqls) => {
          batches += 1;
          return batches > 1 && sqls.some((sql) => sql.includes("DELETE FROM page_cache WHERE"));
        },
        preparedSql,
      }),
    );
    await store.set("a", cachedPage("one"), { tags: ["t"], ttlMs: 60_000 });
    gate.arm();
    const invalidating = store.invalidateTags(["t"]);
    await expectPending(invalidating);
    gate.release();
    await invalidating;
    compat.close();
  });

  it("does not settle invalidation until the generation bump batch settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1PageCacheStore(
        gatedDb({
          compat,
          gate,
          gateBatch: (sqls) =>
            sqls.some((sql) => sql.includes("INSERT INTO page_cache_tag_generations")),
          preparedSql,
        }),
      );
    await store.set("a", cachedPage("one"), { tags: ["t"], ttlMs: 60_000 });
    gate.arm();
    const invalidating = store.invalidateTags(["t"]);
    await expectPending(invalidating);
    gate.release();
    await invalidating;
    compat.close();
  });

  it("does not settle invalidation until the epoch reset batch settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1PageCacheStore(
        gatedDb({
          compat,
          gate,
          gateBatch: (sqls) =>
            sqls.some((sql) => sql.includes("page_cache_tag_generation_epoch (id, epoch)")),
          preparedSql,
        }),
      );
    await store.set("a", cachedPage("one"), { tags: ["t"], ttlMs: 60_000 });
    compat.raw
      .prepare(
        "INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, ?) ON CONFLICT(tag) DO UPDATE SET generation = excluded.generation",
      )
      .run("t", SCALE - 1);
    gate.arm();
    const invalidating = store.invalidateTags(["t"]);
    await expectPending(invalidating);
    gate.release();
    await invalidating;
    compat.close();
  });
});
