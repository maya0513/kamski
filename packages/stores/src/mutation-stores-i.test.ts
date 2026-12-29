import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { cachedPage } from "./page-cache.test-contract.ts";
import { createMemoryPageCacheStore, createPageCache } from "./page-cache-store.ts";
import { createSqlitePageCacheStore, storedGeneration } from "./page-cache-store-sqlite.ts";
import { openSqliteDriver } from "./sqlite-driver.ts";
import { createStoreValueCodec } from "./store-encryption.ts";
import { initialTagGenerationState, tagGenerationsMatch } from "./tag-generations.ts";

const SCALE = 4_294_967_296;
const KEY = "0123456789abcdef0123456789abcdef";

describe("sqlite page cache survivor edges", () => {
  it("falls back to the epoch base outside the stored generation range", () => {
    expect(storedGeneration(0, 1)).toBe(SCALE);
    expect(storedGeneration(SCALE, 1)).toBe(SCALE);
    expect(storedGeneration(2 * SCALE, 1)).toBe(SCALE);
    expect(storedGeneration(SCALE + 5, 1)).toBe(SCALE + 5);
  });

  it("decodes a value encrypted under the page-cache kind", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-"));
    try {
      const path = join(dir, "cache.db");
      const first = createSqlitePageCacheStore({ encryption: { key: KEY }, path });
      await first.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
      first.close();
      const codec = createStoreValueCodec({ key: KEY }, "page-cache");
      const driver = openSqliteDriver(path);
      const encoded = await codec.encode(JSON.stringify(cachedPage("two")), "a");
      driver.prepare("UPDATE page_cache SET value = ? WHERE key = ?").run(encoded, "a");
      driver.close();
      const second = createSqlitePageCacheStore({ encryption: { key: KEY }, path });
      await expect(second.get("a")).resolves.toEqual(cachedPage("two"));
      second.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("memory page cache survivor edges", () => {
  it("rejects a tagGenerations snapshot that does not match the tags", () => {
    const cache = createPageCache<string>();
    expect(() =>
      cache.set("a", "value", { now: 0, tagGenerations: [0, 0], tags: ["t"], ttlMs: 1000 }),
    ).toThrow("page cache tagGenerations must hold one non-negative integer generation per tag");
  });

  it("returns false and stores nothing when generations do not match", () => {
    const cache = createPageCache<string>();
    expect(cache.set("a", "value", { now: 0, tagGenerations: [1], tags: ["t"], ttlMs: 1000 })).toBe(
      false,
    );
    expect(cache.get("a", 0)).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it("returns false for a value larger than maxBytes and true otherwise", () => {
    const cache = createPageCache<string>(10, 4);
    expect(cache.set("big", "12345", { now: 0, tags: [], ttlMs: 1000 })).toBe(false);
    expect(cache.get("big", 0)).toBeUndefined();
    expect(cache.set("small", "1234", { now: 0, tags: [], ttlMs: 1000 })).toBe(true);
    expect(cache.get("small", 0)).toBe("1234");
  });

  it("rejects a mismatched tagGenerations snapshot through the memory store", async () => {
    const store = createMemoryPageCacheStore();
    await expect(
      store.set("a", cachedPage("one"), { tagGenerations: [0, 0], tags: ["t"], ttlMs: 1000 }),
    ).rejects.toThrow(
      "page cache tagGenerations must hold one non-negative integer generation per tag",
    );
  });

  it("keeps an encrypted entry readable across repeated gets", async () => {
    const store = createMemoryPageCacheStore(undefined, { encryption: { key: KEY } });
    await store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
    await expect(store.get("a")).resolves.toEqual(cachedPage("one"));
    await expect(store.get("a")).resolves.toEqual(cachedPage("one"));
  });

  it("does not match a snapshot longer than the tag list", () => {
    expect(
      tagGenerationsMatch(initialTagGenerationState(), { snapshot: [0, 0], tags: ["t"] }),
    ).toBe(false);
    expect(tagGenerationsMatch(initialTagGenerationState(), { snapshot: [0], tags: ["t"] })).toBe(
      true,
    );
  });
});
