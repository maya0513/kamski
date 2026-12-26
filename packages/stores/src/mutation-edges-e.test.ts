import { mkdtemp, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createD1PageCacheStore, createD1RateLimitStore } from "./d1.ts";
import {
  createMemoryRateLimitStore,
  defineDeferredRateLimitStore,
  type RateLimitStore,
} from "./rate-limit-store.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";
import {
  createSqlitePageCacheStore,
  createSqliteRateLimitStore,
  createSqliteSessionStore,
} from "./sqlite.ts";
import { cachedPage } from "./page-cache.test-contract.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "kamski-stores-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(async (dir) => rm(dir, { force: true, recursive: true })));
});

describe("d1 page cache generations", () => {
  it("increments the generation on every invalidation", async () => {
    const compat = createD1Compat();
    const store = createD1PageCacheStore(compat.db);
    await store.set("a", cachedPage("one"), { tags: ["t"], ttlMs: 60_000 });
    await store.invalidateTags(["t"]);
    await expect(store.tagGenerations?.(["t"])).resolves.toEqual([1]);
    await store.invalidateTags(["t"]);
    await expect(store.tagGenerations?.(["t"])).resolves.toEqual([2]);
    compat.close();
  });

  it("does not reset the epoch when invalidating a tracked tag at capacity", async () => {
    const compat = createD1Compat();
    const store = createD1PageCacheStore(compat.db);
    await store.invalidateTags(["t"]);
    compat.raw.exec("BEGIN");
    const insert = compat.raw.prepare(
      "INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, 1)",
    );
    for (let i = 0; i < 4095; i += 1) {
      insert.run(`filler:${i}`);
    }
    compat.raw.exec("COMMIT");
    await store.invalidateTags(["t"]);
    await expect(store.tagGenerations?.(["t"])).resolves.toEqual([2]);
    compat.close();
  });
});

describe("memory rate limit eviction", () => {
  it("sweeps expired windows before evicting live ones", async () => {
    const store = createMemoryRateLimitStore({ maxEntries: 2 });
    await store.consume("b", { limit: 10, now: 0, windowMs: 100_000 });
    await store.consume("a", { limit: 10, now: 0, windowMs: 1000 });
    await store.consume("c", { limit: 10, now: 2000, windowMs: 100_000 });
    await expect(store.peek("b", { limit: 10, now: 2000, windowMs: 1000 })).resolves.toMatchObject({
      remaining: 9,
    });
    await expect(store.peek("c", { limit: 10, now: 2000, windowMs: 1000 })).resolves.toMatchObject({
      remaining: 9,
    });
  });

  it("sweeps on record too", async () => {
    const store = createMemoryRateLimitStore({ maxEntries: 2 });
    await store.record("b", { now: 0, windowMs: 100_000 });
    await store.record("a", { now: 0, windowMs: 1000 });
    await store.record("c", { now: 2000, windowMs: 100_000 });
    await expect(store.peek("b", { limit: 10, now: 2000, windowMs: 1000 })).resolves.toMatchObject({
      remaining: 9,
    });
  });

  it("does not evict when adding to an existing window at capacity", async () => {
    const store = createMemoryRateLimitStore({ maxEntries: 2 });
    await store.consume("b", { limit: 10, now: 0, windowMs: 100_000 });
    await store.consume("a", { limit: 10, now: 0, windowMs: 100_000 });
    await store.consume("a", { limit: 10, now: 0, windowMs: 100_000 });
    await expect(store.peek("b", { limit: 10, now: 0, windowMs: 1000 })).resolves.toMatchObject({
      remaining: 9,
    });
    await expect(store.peek("a", { limit: 10, now: 0, windowMs: 1000 })).resolves.toMatchObject({
      remaining: 8,
    });
  });

  it("frees capacity when a window prunes to empty", async () => {
    const store = createMemoryRateLimitStore({ maxEntries: 2 });
    await store.consume("b", { limit: 10, now: 0, windowMs: 100_000 });
    await store.consume("a", { limit: 10, now: 0, windowMs: 1000 });
    await store.peek("a", { limit: 10, now: 2000, windowMs: 1000 });
    await store.consume("c", { limit: 10, now: 2000, windowMs: 100_000 });
    await expect(store.peek("b", { limit: 10, now: 2000, windowMs: 1000 })).resolves.toMatchObject({
      remaining: 9,
    });
  });

  it("propagates deferred record and reset failures", async () => {
    const inner: RateLimitStore = {
      scope: "process",
      consume: async () => ({ allowed: true, remaining: 0, resetAt: null, retryAfterMs: 0 }),
      peek: async () => ({ allowed: true, remaining: 0, resetAt: null, retryAfterMs: 0 }),
      record: async (): Promise<void> => {
        throw new Error("record failed");
      },
      reset: async (): Promise<void> => {
        throw new Error("reset failed");
      },
    };
    const deferred = defineDeferredRateLimitStore(() => inner, { scope: "process" });
    deferred.bind({});
    await expect(deferred.store.record("k", { now: 0, windowMs: 1000 })).rejects.toThrow(
      "record failed",
    );
    await expect(deferred.store.reset("k")).rejects.toThrow("reset failed");
  });
});

describe("rate limit stores reject invalid keys on every method", () => {
  it("d1 and sqlite record and reset validate the key", async () => {
    const compat = createD1Compat();
    const d1 = createD1RateLimitStore(compat.db);
    await expect(d1.record("", { now: 0, windowMs: 1000 })).rejects.toThrow("rate limit store key");
    await expect(d1.reset("")).rejects.toThrow("rate limit store key");
    await d1.consume("k", { limit: 1, now: 0, windowMs: 1000 });
    const indexes = compat.raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'rate_limits'")
      .all()
      .map((row) => row.name as string);
    expect(indexes).toContain("rate_limits_key_expires_at");
    expect(indexes).toContain("rate_limits_expires_at");
    compat.close();

    const sqlite = createSqliteRateLimitStore({ path: join(await tempDir(), "rl.db") });
    await expect(sqlite.record("", { now: 0, windowMs: 1000 })).rejects.toThrow(
      "rate limit store key",
    );
    await expect(sqlite.reset("")).rejects.toThrow("rate limit store key");
    sqlite.close();
  });

  it("d1 record and reset propagate database failures", async () => {
    const compat = createD1Compat();
    const failing = {
      batch: async (): Promise<never> => {
        throw new Error("d1 batch failed");
      },
      prepare: compat.db.prepare.bind(compat.db),
    };
    const store = createD1RateLimitStore(failing);
    await expect(store.record("k", { now: 0, windowMs: 1000 })).rejects.toThrow();
    compat.close();
  });
});

describe("sqlite stores close", () => {
  it("closing stops further use", async () => {
    const dir = await tempDir();
    const sessions = createSqliteSessionStore({ path: join(dir, "sessions.db") });
    await sessions.set("s", { n: 1 });
    sessions.close();
    await expect(sessions.get("s")).rejects.toThrow();

    const rate = createSqliteRateLimitStore({ path: join(dir, "rate.db") });
    await rate.consume("k", { limit: 1, now: 0, windowMs: 1000 });
    rate.close();
    await expect(rate.peek("k", { limit: 1, now: 0, windowMs: 1000 })).rejects.toThrow();

    const pages = createSqlitePageCacheStore({ path: join(dir, "pages.db") });
    await pages.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
    pages.close();
    await expect(pages.get("a")).rejects.toThrow();
  });

  it("releases the database when migration fails", async () => {
    const path = join(await tempDir(), "bad.db");
    expect(() =>
      openMigratedSqliteDriver(path, "bad", [["CREATE TABLE t (id INTEGER)", "NOT SQL"]]),
    ).toThrow();
    const driver = openMigratedSqliteDriver(path, "good", [
      ["CREATE TABLE IF NOT EXISTS t (id INTEGER)"],
    ]);
    driver.close();
  });
});

describe("sqlite page cache generations at capacity", () => {
  it("does not reset the epoch when invalidating a tracked tag", async () => {
    const store = createSqlitePageCacheStore({ path: join(await tempDir(), "pages.db") });
    await store.invalidateTags(["t"]);
    await store.invalidateTags(Array.from({ length: 4095 }, (_unused, index) => `filler:${index}`));
    await store.invalidateTags(["t"]);
    await expect(store.tagGenerations?.(["t"])).resolves.toEqual([2]);
    store.close();
  });
});

describe("memory rate limit sweep scheduling", () => {
  it("sweeps a later expiry after an earlier sweep", async () => {
    const store = createMemoryRateLimitStore({ maxEntries: 2 });
    await store.consume("x", { limit: 10, now: 0, windowMs: 1_000_000 });
    await store.consume("a", { limit: 10, now: 0, windowMs: 1000 });
    await store.consume("c", { limit: 10, now: 2000, windowMs: 100_000 });
    await store.consume("d", { limit: 10, now: 200_000, windowMs: 100_000 });
    await expect(
      store.peek("x", { limit: 10, now: 200_000, windowMs: 1000 }),
    ).resolves.toMatchObject({ remaining: 9 });
    await expect(
      store.peek("d", { limit: 10, now: 200_000, windowMs: 1000 }),
    ).resolves.toMatchObject({ remaining: 9 });
  });
});

describe("sqlite page cache generation bound", () => {
  it("does not reset the epoch for a tracked tag at the bound", async () => {
    const path = join(await tempDir(), "cache.db");
    const seed = createSqlitePageCacheStore({ path });
    await seed.invalidateTags(["tracked"]);
    seed.close();
    const raw = new DatabaseSync(path);
    raw.exec("BEGIN");
    const insert = raw.prepare(
      "INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, 1)",
    );
    for (let index = 0; index < 4094; index += 1) {
      insert.run(`filler:${index}`);
    }
    raw.exec("COMMIT");
    raw.close();
    const store = createSqlitePageCacheStore({ path });
    await store.invalidateTags(["tracked", "a", "b"]);
    await expect(store.tagGenerations?.(["tracked", "a", "b"])).resolves.toEqual([
      4_294_967_296, 4_294_967_296, 4_294_967_297,
    ]);
    store.close();
  });
});
