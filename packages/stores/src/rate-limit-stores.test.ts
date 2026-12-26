import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { createD1RateLimitStore } from "./d1.ts";
import { createMemoryRateLimitStore, defineDeferredRateLimitStore } from "./index.ts";
import { createSqliteRateLimitStore } from "./sqlite.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { describeRateLimitStoreContract } from "./rate-limit-store.test-contract.ts";

describeRateLimitStoreContract("createMemoryRateLimitStore", () => ({
  cleanup: () => {},
  store: createMemoryRateLimitStore(),
}));

describeRateLimitStoreContract("createSqliteRateLimitStore", () => {
  const dir = mkdtempSync(join(tmpdir(), "kamski-rate-limit-")),
    store = createSqliteRateLimitStore({ path: join(dir, "rate-limits.db") });
  return {
    cleanup: () => {
      store.close();
      rmSync(dir, { force: true, recursive: true });
    },
    store,
  };
});

describeRateLimitStoreContract("createD1RateLimitStore", () => {
  const compat = createD1Compat();
  return {
    cleanup: () => {
      compat.close();
    },
    store: createD1RateLimitStore(compat.db),
  };
});

describe("createMemoryRateLimitStore bounds", () => {
  it("rejects an invalid maxEntries", () => {
    expect(() => createMemoryRateLimitStore({ maxEntries: 0 })).toThrow(
      "maxEntries must be a positive integer",
    );
    expect(() => createMemoryRateLimitStore({ maxEntries: 1.5 })).toThrow(
      "maxEntries must be a positive integer",
    );
  });

  it("evicts the oldest window at the entry bound", async () => {
    const store = createMemoryRateLimitStore({ maxEntries: 2 }),
      window = { limit: 1, now: 0, windowMs: 60_000 };
    await store.consume("a", window);
    await store.consume("b", window);
    await expect(store.consume("a", window)).resolves.toMatchObject({ allowed: false });
    await store.consume("c", window);
    await expect(store.peek("a", window)).resolves.toMatchObject({ allowed: true, resetAt: null });
    await expect(store.peek("b", window)).resolves.toMatchObject({ allowed: false });
  });

  it("reports the earliest expiry when windows differ", async () => {
    const store = createMemoryRateLimitStore();
    await store.record("key", { now: 1000, windowMs: 10_000 });
    await store.record("key", { now: 2000, windowMs: 1000 });
    await expect(store.peek("key", { limit: 5, now: 2500, windowMs: 1000 })).resolves.toEqual({
      allowed: true,
      remaining: 3,
      resetAt: 3000,
      retryAfterMs: 0,
    });
  });

  it("sweeps expired windows when a later write comes due", async () => {
    const store = createMemoryRateLimitStore();
    await store.consume("short", { limit: 5, now: 0, windowMs: 1000 });
    await store.consume("long", { limit: 5, now: 0, windowMs: 60_000 });
    await store.consume("later", { limit: 5, now: 2000, windowMs: 60_000 });
    await expect(
      store.peek("short", { limit: 5, now: 2000, windowMs: 1000 }),
    ).resolves.toMatchObject({ remaining: 5, resetAt: null });
    await expect(store.peek("long", { limit: 5, now: 2000, windowMs: 60_000 })).resolves.toEqual({
      allowed: true,
      remaining: 4,
      resetAt: 60_000,
      retryAfterMs: 0,
    });
  });
});

describe("defineDeferredRateLimitStore", () => {
  it("delegates to the store built from the bound env", async () => {
    const deferred = defineDeferredRateLimitStore(
      (env) =>
        createMemoryRateLimitStore({
          maxEntries: (env as { maxEntries: number }).maxEntries,
        }),
      { scope: "process" },
    );
    deferred.bind(undefined);
    deferred.bind({ maxEntries: 10 });
    const window = { limit: 1, now: 0, windowMs: 60_000 };
    await expect(deferred.store.consume("a", window)).resolves.toMatchObject({ allowed: true });
    await expect(deferred.store.peek("a", window)).resolves.toMatchObject({ allowed: false });
    await deferred.store.record("b", { now: 0, windowMs: 60_000 });
    await deferred.store.reset("a");
    await expect(deferred.store.consume("a", window)).resolves.toMatchObject({ allowed: true });
  });
});

describe("createSqliteRateLimitStore persistence", () => {
  it("persists windows across instances and records the schema version", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-rate-limit-")),
      path = join(dir, "rate-limits.db"),
      first = createSqliteRateLimitStore({ path }),
      window = { limit: 2, now: 0, windowMs: 60_000 };
    await first.consume("a", window);
    first.close();
    const second = createSqliteRateLimitStore({ path });
    await expect(second.peek("a", window)).resolves.toMatchObject({ remaining: 1 });
    second.close();
    const db = new DatabaseSync(path);
    try {
      expect(
        db.prepare("SELECT version FROM kamski_schema_versions WHERE name = ?").get("rate_limits")
          ?.version,
      ).toBe(2);
    } finally {
      db.close();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("sweeps expired rows on a due write and refuses a newer schema", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-rate-limit-")),
      path = join(dir, "rate-limits.db"),
      store = createSqliteRateLimitStore({ path });
    await store.consume("short", { limit: 5, now: 0, windowMs: 1000 });
    await store.consume("long", { limit: 5, now: 0, windowMs: 60_000 });
    await store.consume("later", { limit: 5, now: 2000, windowMs: 60_000 });
    store.close();
    const db = new DatabaseSync(path);
    try {
      expect(
        db
          .prepare("SELECT key FROM rate_limits ORDER BY key")
          .all()
          .map((row) => row.key),
      ).toEqual(["later", "long"]);
      db.prepare("UPDATE kamski_schema_versions SET version = 99 WHERE name = ?").run(
        "rate_limits",
      );
    } finally {
      db.close();
    }
    expect(() => createSqliteRateLimitStore({ path })).toThrow("newer than the supported version");
    rmSync(dir, { force: true, recursive: true });
  });
});

describe("createD1RateLimitStore persistence", () => {
  it("persists windows across instances, sweeps expired rows, and retries after a refused schema", async () => {
    const compat = createD1Compat(),
      first = createD1RateLimitStore(compat.db),
      window = { limit: 5, now: 0, windowMs: 1000 };
    await first.consume("short", window);
    await first.consume("long", { limit: 5, now: 0, windowMs: 60_000 });
    const second = createD1RateLimitStore(compat.db);
    await expect(second.peek("short", window)).resolves.toMatchObject({ remaining: 4 });
    await second.consume("later", { limit: 5, now: 2000, windowMs: 60_000 });
    expect(
      compat.raw
        .prepare("SELECT key FROM rate_limits ORDER BY key")
        .all()
        .map((row) => row.key),
    ).toEqual(["later", "long"]);
    expect(
      compat.raw
        .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
        .get("rate_limits")?.version,
    ).toBe(2);
    compat.raw
      .prepare("UPDATE kamski_schema_versions SET version = 99 WHERE name = ?")
      .run("rate_limits");
    const refused = createD1RateLimitStore(compat.db);
    await expect(refused.peek("long", window)).rejects.toThrow("newer than the supported version");
    compat.raw
      .prepare("UPDATE kamski_schema_versions SET version = 2 WHERE name = ?")
      .run("rate_limits");
    await expect(
      refused.peek("long", { limit: 5, now: 2000, windowMs: 60_000 }),
    ).resolves.toMatchObject({
      remaining: 4,
    });
    compat.close();
  });
});
