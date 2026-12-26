import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import type { D1DatabaseLike, KvNamespaceLike } from "@kamski-js/core";
import { createMemoryPageCacheStore, type PageCacheStore } from "./index.ts";
import {
  createPrefixedPageCacheStore,
  MAX_TAG_GENERATIONS,
  TAG_GENERATION_EPOCH_SCALE,
} from "./internal.ts";
import { createD1PageCacheStore } from "./d1.ts";
import { createKvPageCacheStore } from "./kv.ts";

import { createSqlitePageCacheStore } from "./sqlite.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { cachedPage } from "./page-cache.test-contract.ts";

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
        scope: "process",
        get: async () => undefined,
        invalidateTags: async (): Promise<void> => {},
        set: async (): Promise<void> => {},
      },
      store = createPrefixedPageCacheStore(inner, "dev:");
    expect(store.tagGenerations).toBeUndefined();
  });
});

describe("page cache tag generations in the memory store", () => {
  it("bounds tracked tags with an epoch reset each time capacity is passed", async () => {
    const store = createMemoryPageCacheStore(),
      stale = await store.tagGenerations?.(["book:dune"]);
    await store.invalidateTags(
      Array.from({ length: MAX_TAG_GENERATIONS }, (_value, index) => `book:${index}`),
    );
    await expect(store.tagGenerations?.(["book:0"])).resolves.toEqual([1]);
    await store.invalidateTags(["book:overflow"]);
    await expect(store.tagGenerations?.(["book:0", "book:overflow", "book:dune"])).resolves.toEqual(
      [TAG_GENERATION_EPOCH_SCALE, TAG_GENERATION_EPOCH_SCALE + 1, TAG_GENERATION_EPOCH_SCALE],
    );
    await store.set("/stale", cachedPage("stale"), {
      tagGenerations: stale,
      tags: ["book:dune"],
      ttlMs: 60_000,
    });
    await expect(store.get("/stale")).resolves.toBeUndefined();
    await store.invalidateTags(
      Array.from({ length: MAX_TAG_GENERATIONS }, (_value, index) => `film:${index}`),
    );
    await expect(
      store.tagGenerations?.(["book:overflow", "film:0", `film:${MAX_TAG_GENERATIONS - 1}`]),
    ).resolves.toEqual([
      2 * TAG_GENERATION_EPOCH_SCALE,
      2 * TAG_GENERATION_EPOCH_SCALE,
      2 * TAG_GENERATION_EPOCH_SCALE + 1,
    ]);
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

describe("page cache tag generation epochs with stored epoch records", () => {
  it("reads an unreadable kv epoch and count as zero and expires generation keys", async () => {
    const entries = new Map<string, { expirationTtl: number | undefined; value: string }>([
        ["page-cache:generation-epoch", { expirationTtl: undefined, value: "one" }],
        ["page-cache:generation-count", { expirationTtl: undefined, value: "-1" }],
      ]),
      kv: KvNamespaceLike = {
        delete: async (key: string): Promise<void> => {
          entries.delete(key);
        },
        get: async (key: string): Promise<string | null> => entries.get(key)?.value ?? null,
        put: async (
          key: string,
          value: string,
          options?: { expirationTtl?: number },
        ): Promise<void> => {
          entries.set(key, { expirationTtl: options?.expirationTtl, value });
        },
      },
      store = createKvPageCacheStore(kv);
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([0]);
    expect(entries.has("page-cache:generation-epoch")).toBe(false);
    await store.invalidateTags(["numbers"]);
    await store.invalidateTags(["numbers"]);
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([2]);
    expect(entries.get("page-cache:generation-count")?.value).toBe("1");
    expect(entries.get("page-cache:generation:numbers")).toEqual({
      expirationTtl: 90 * 24 * 3600,
      value: "2",
    });
    entries.set("page-cache:generation-epoch", { expirationTtl: undefined, value: "1" });
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([
      TAG_GENERATION_EPOCH_SCALE,
    ]);
    await store.invalidateTags(["numbers"]);
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([
      TAG_GENERATION_EPOCH_SCALE + 1,
    ]);
  });

  it("reads a stored d1 epoch and discards snapshots from earlier epochs", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore(compat.db);
    await store.set("seed", cachedPage("seed"), { tags: [], ttlMs: 60_000 });
    compat.raw
      .prepare("INSERT INTO page_cache_tag_generation_epoch (id, epoch) VALUES (1, ?)")
      .run("one");
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([0]);
    compat.raw.prepare("UPDATE page_cache_tag_generation_epoch SET epoch = 2 WHERE id = 1").run();
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([
      2 * TAG_GENERATION_EPOCH_SCALE,
    ]);
    await store.set("a", cachedPage("stale"), {
      tagGenerations: [0],
      tags: ["numbers"],
      ttlMs: 60_000,
    });
    await expect(store.get("a")).resolves.toBeUndefined();
    await store.set("a", cachedPage("fresh"), {
      tagGenerations: [2 * TAG_GENERATION_EPOCH_SCALE],
      tags: ["numbers"],
      ttlMs: 60_000,
    });
    await expect(store.get("a")).resolves.toEqual(cachedPage("fresh"));
    compat.close();
  });

  it("reads a stored sqlite epoch and discards snapshots from earlier epochs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-epoch-")),
      path = join(dir, "cache.db"),
      store = createSqlitePageCacheStore({ path });
    try {
      const raw = new DatabaseSync(path);
      raw.prepare("INSERT INTO page_cache_tag_generation_epoch (id, epoch) VALUES (1, ?)").run(-1);
      raw.close();
      await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([0]);
      const raw2 = new DatabaseSync(path);
      raw2.prepare("UPDATE page_cache_tag_generation_epoch SET epoch = 2 WHERE id = 1").run();
      raw2.close();
      await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([
        2 * TAG_GENERATION_EPOCH_SCALE,
      ]);
      await store.set("a", cachedPage("stale"), {
        tagGenerations: [0],
        tags: ["numbers"],
        ttlMs: 60_000,
      });
      await expect(store.get("a")).resolves.toBeUndefined();
    } finally {
      store.close();
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("page cache tag generation count rollover", () => {
  it("rolls the sqlite epoch over when a count would reach the epoch scale", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-count-rollover-")),
      path = join(dir, "cache.db"),
      store = createSqlitePageCacheStore({ path });
    try {
      const raw = new DatabaseSync(path);
      raw
        .prepare("INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, ?), (?, ?)")
        .run("numbers", TAG_GENERATION_EPOCH_SCALE - 1, "letters", 5);
      raw.close();
      const stale = await store.tagGenerations?.(["numbers", "letters"]);
      expect(stale).toEqual([TAG_GENERATION_EPOCH_SCALE - 1, 5]);
      await store.invalidateTags(["letters", "numbers"]);
      await expect(store.tagGenerations?.(["numbers", "letters"])).resolves.toEqual([
        TAG_GENERATION_EPOCH_SCALE + 1,
        TAG_GENERATION_EPOCH_SCALE,
      ]);
      await store.set("a", cachedPage("stale"), {
        tagGenerations: stale,
        tags: ["numbers", "letters"],
        ttlMs: 60_000,
      });
      await expect(store.get("a")).resolves.toBeUndefined();
    } finally {
      store.close();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("rolls the d1 epoch over when a count would reach the epoch scale", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore(compat.db);
    await store.set("seed", cachedPage("seed"), { tags: [], ttlMs: 60_000 });
    compat.raw
      .prepare("INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, ?), (?, ?)")
      .run("numbers", TAG_GENERATION_EPOCH_SCALE - 1, "letters", 5);
    await store.invalidateTags(["letters", "numbers"]);
    await expect(store.tagGenerations?.(["numbers", "letters"])).resolves.toEqual([
      TAG_GENERATION_EPOCH_SCALE + 1,
      TAG_GENERATION_EPOCH_SCALE,
    ]);
    compat.close();
  });

  it("rolls the kv epoch over when a count would reach the epoch scale", async () => {
    const entries = new Map<string, string>([
        ["page-cache:generation:numbers", String(TAG_GENERATION_EPOCH_SCALE - 1)],
        ["page-cache:generation:letters", "5"],
        ["page-cache:generation-count", "2"],
      ]),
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
    await store.invalidateTags(["letters", "numbers"]);
    await expect(store.tagGenerations?.(["numbers", "letters"])).resolves.toEqual([
      TAG_GENERATION_EPOCH_SCALE + 1,
      TAG_GENERATION_EPOCH_SCALE,
    ]);
    expect(entries.get("page-cache:generation-epoch")).toBe("1");
    expect(entries.get("page-cache:generation-count")).toBe("1");
  });
});
