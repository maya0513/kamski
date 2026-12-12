import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import type { D1DatabaseLike } from "@kamski-js/backend";
import {
  createMemoryPageCacheStore,
  createPrefixedPageCacheStore,
  type PageCacheStore,
} from "../src/routing/page-cache.ts";
import { createD1PageCacheStore } from "../src/routing/page-cache-d1.ts";
import { createKvPageCacheStore, type KvNamespaceLike } from "../src/routing/page-cache-kv.ts";
import { createSqlitePageCacheStore } from "../src/sqlite/store.ts";
import { createD1Compat } from "./d1-compat.ts";
import { cachedPage } from "./page-cache-contract.ts";

describe("page cache tag generations in the prefixed store", () => {
  it("prefixes the tags whose generations it snapshots and checks", async () => {
    const backing = createMemoryPageCacheStore(),
      store = createPrefixedPageCacheStore(backing, "dev:build:");
    const stale = await store.tagGenerations?.(["numbers"]);
    await store.invalidateTags(["numbers"]);
    await store.set("/cached", cachedPage("stale"), {
      tagGenerations: stale,
      tags: ["numbers"],
      ttlMs: 60_000,
    });
    await expect(store.get("/cached")).resolves.toBeUndefined();
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([1]);
    await expect(backing.tagGenerations?.(["numbers"])).resolves.toEqual([0]);
    await expect(backing.tagGenerations?.(["dev:build:numbers"])).resolves.toEqual([1]);
  });

  it("stays unimplemented when the inner store has no generations", () => {
    const inner: PageCacheStore = {
        get: async () => undefined,
        invalidateTags: async (): Promise<void> => {},
        set: async (): Promise<void> => {},
      },
      store = createPrefixedPageCacheStore(inner, "dev:");
    expect(store.tagGenerations).toBeUndefined();
  });
});

describe("page cache tag generations with unreadable stored values", () => {
  it("reads a non-integer d1 generation as zero and stores against it", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore(compat.db);
    await store.set("seed", cachedPage("seed"), { tags: [], ttlMs: 60_000 });
    compat.raw
      .prepare("INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, ?)")
      .run("numbers", "one");
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([0]);
    await store.set("a", cachedPage("one"), {
      tagGenerations: [0],
      tags: ["numbers"],
      ttlMs: 60_000,
    });
    await expect(store.get("a")).resolves.toEqual(cachedPage("one"));
    await store.invalidateTags(["numbers"]);
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([1]);
    compat.close();
  });

  it("reads a missing d1 batch result as generation zero", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore({
        batch: async (statements) =>
          statements.some(
            (statement) =>
              "sql" in statement &&
              String(statement.sql).includes("SELECT generation FROM page_cache_tag_generations"),
          )
            ? []
            : compat.db.batch(statements as never),
        prepare: (sql: string) => compat.db.prepare(sql),
      } satisfies D1DatabaseLike);
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([0]);
    compat.close();
  });

  it("reads a non-integer sqlite generation as zero and stores against it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-generations-")),
      path = join(dir, "cache.db"),
      store = createSqlitePageCacheStore({ path });
    try {
      const raw = new DatabaseSync(path);
      raw
        .prepare("INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, ?)")
        .run("numbers", "one");
      raw.close();
      await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([0]);
      await store.set("a", cachedPage("one"), {
        tagGenerations: [0],
        tags: ["numbers"],
        ttlMs: 60_000,
      });
      await expect(store.get("a")).resolves.toEqual(cachedPage("one"));
      await store.invalidateTags(["numbers"]);
      await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([1]);
    } finally {
      store.close();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("reads an unreadable kv generation as zero and replaces it on invalidation", async () => {
    const entries = new Map<string, string>([["page-cache:generation:numbers", "one"]]),
      kv: KvNamespaceLike = {
        delete: async (key: string): Promise<void> => {
          entries.delete(key);
        },
        get: async (key: string): Promise<string | null> => entries.get(key) ?? null,
        put: async (key: string, value: string): Promise<void> => {
          entries.set(key, value);
        },
      },
      store = createKvPageCacheStore(kv);
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([0]);
    expect(entries.has("page-cache:generation:numbers")).toBe(false);
    entries.set("page-cache:generation:numbers", "-1");
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([0]);
    await store.invalidateTags(["numbers"]);
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([1]);
  });
});
