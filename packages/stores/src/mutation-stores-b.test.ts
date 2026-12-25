import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";
import {
  createSqliteMailOutboxStore,
  createSqlitePasswordResetStore,
} from "./account-stores-sqlite.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { createGate, gatedDb } from "./d1.test-helpers.ts";
import { createD1JobDedupeStore } from "./job-dedupe-store-d1.ts";
import { createSqliteJobDedupeStore } from "./job-dedupe-store-sqlite.ts";
import { createFileObjectStore } from "./object-store-file.ts";
import { assertListOptions, etagOf, resolvePutOptions } from "./object-store.ts";
import { resolvePageCacheStore } from "./page-cache-declaration.ts";
import { createD1PageCacheStore } from "./page-cache-store-d1.ts";
import { createPageCache, validateCachedPage } from "./page-cache-store.ts";
import { createSqlitePageCacheStore } from "./page-cache-store-sqlite.ts";
import { cachedPage } from "./page-cache.test-contract.ts";
import { TAG_GENERATION_EPOCH_SCALE } from "./tag-generations.ts";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "kamski-mutation-"));
}

describe("job dedupe completion boundary", () => {
  it("deletes the record when retention ends exactly now in sqlite", async () => {
    const dir = tempDir();
    try {
      const store = createSqliteJobDedupeStore({ path: join(dir, "app.db") });
      await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "job-1" }, 0);
      await store.complete("k", "job-1", 100, 100);
      await expect(store.peek("k", 99)).resolves.toBeNull();
      store.close();
      await expect(store.peek("k", 0)).rejects.toThrow();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("deletes the record when retention ends exactly now in d1", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1JobDedupeStore(compat.db);
      await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "job-1" }, 0);
      await store.complete("k", "job-1", 100, 100);
      await expect(store.peek("k", 99)).resolves.toBeNull();
    } finally {
      compat.close();
    }
  });

  it("waits for d1 schema creation and writes", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1JobDedupeStore(
        gatedDb({
          compat,
          gate,
          gateRun: (sql) => sql.startsWith("DELETE FROM job_dedupe_keys"),
          preparedSql,
        }),
      );
    try {
      await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "job-1" }, 0);
      gate.arm();
      const completing = store.complete("k", "job-1", 100, 100);
      await expectPending(completing);
      gate.release();
      await completing;
      await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "job-2" }, 0);
      gate.arm();
      const releasing = store.release("k", "job-2");
      await expectPending(releasing);
      gate.release();
      await releasing;
    } finally {
      compat.close();
    }
  });

  it("waits for the complete write in d1", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1JobDedupeStore(
        gatedDb({
          compat,
          gate,
          gateRun: (sql) => sql.startsWith("UPDATE job_dedupe_keys"),
          preparedSql,
        }),
      );
    try {
      await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "job-1" }, 0);
      gate.arm();
      const completing = store.complete("k", "job-1", 2000, 100);
      await expectPending(completing);
      gate.release();
      await completing;
      await expect(store.peek("k", 1500)).resolves.toMatchObject({ expiresAt: 2000 });
    } finally {
      compat.close();
    }
  });
});

describe("d1 job dedupe schema gate", () => {
  it("waits for schema creation before completing or releasing", async () => {
    await Promise.all(
      [
        async (store: ReturnType<typeof createD1JobDedupeStore>) =>
          store.complete("k", "job-1", 2000, 100),
        async (store: ReturnType<typeof createD1JobDedupeStore>) => store.release("k", "job-1"),
      ].map(async (call) => {
        const compat = createD1Compat(),
          gate = createGate(),
          preparedSql: string[] = [],
          store = createD1JobDedupeStore(
            gatedDb({ compat, gate, gateBatch: (_sqls, count) => count === 1, preparedSql }),
          );
        gate.arm();
        const pending = call(store);
        await expectPending(pending);
        gate.release();
        await pending;
        compat.close();
      }),
    );
  });
});

describe("sqlite account store close", () => {
  it("closes the underlying driver", async () => {
    const dir = tempDir();
    try {
      const store = createSqliteMailOutboxStore({ path: join(dir, "app.db") });
      await expect(store.list()).resolves.toEqual([]);
      store.close();
      await expect(store.list()).rejects.toThrow();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("object store declarations", () => {
  it("names the list limit and content type rules exactly", () => {
    expect(() => assertListOptions({ limit: "10" } as never)).toThrow(
      "object store list limit must be an integer from 1 to 1000",
    );
    expect(() => resolvePutOptions({ contentType: 123 } as never)).toThrow(
      "object contentType must be a non-empty string",
    );
  });

  it("zero-pads etag bytes", async () => {
    await expect(etagOf(new TextEncoder().encode("2"))).resolves.toBe(
      "d4735e3a265e16eee03f59718b9b5d03019c07d8b6c51f90da3a666eec13ab35",
    );
  });

  it("returns the first key as the cursor when the page holds one object", async () => {
    const dir = tempDir();
    try {
      const store = createFileObjectStore({ directory: dir });
      await store.put("a.txt", "a");
      await store.put("b.txt", "b");
      const page = await store.list({ limit: 1 });
      expect(page.objects.map((object) => object.key)).toEqual(["a.txt"]);
      expect(page.truncated).toBe(true);
      expect(page.cursor).toBe("a.txt");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("page cache declarations and rows", () => {
  it("rejects a function with store methods as a resolved store", () => {
    const fn = Object.assign(() => fn, {
      get: async () => undefined,
      invalidateTags: async () => {},
      set: async () => {},
    });
    expect(() => resolvePageCacheStore(() => fn, {})).toThrow(
      "pageCacheStore must resolve to a page cache store",
    );
  });

  it("rejects a function as a cached page", () => {
    const fn = Object.assign(() => {}, cachedPage("title"));
    expect(validateCachedPage(fn)).toBeUndefined();
    expect(validateCachedPage(cachedPage("title"))).toEqual(cachedPage("title"));
  });

  it("returns a stored page from sqlite", async () => {
    const dir = tempDir();
    try {
      const store = createSqlitePageCacheStore({ path: join(dir, "cache.db") });
      await store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
      await expect(store.get("a")).resolves.toEqual(cachedPage("one"));
      store.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("evicts by recency after repeated fast-path updates", () => {
    const cache = createPageCache<string>(2, 1000);
    cache.set("a", "a1", { now: 0, tags: ["t"], ttlMs: 10_000 });
    cache.set("b", "b1", { now: 0, tags: ["t"], ttlMs: 10_000 });
    cache.set("a", "a2", { now: 1, tags: ["t"], ttlMs: 10_000 });
    cache.set("b", "b2", { now: 2, tags: ["t"], ttlMs: 10_000 });
    cache.set("c", "c", { now: 3, tags: ["t"], ttlMs: 10_000 });
    expect(cache.get("a", 4)).toBeUndefined();
    expect(cache.get("b", 4)).toBe("b2");
    expect(cache.get("c", 4)).toBe("c");
  });
});

describe("d1 page cache generation reset", () => {
  it("bumps every tag in the batch after an epoch reset", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore(compat.db);
    try {
      await store.set("seed", cachedPage("seed"), { tags: [], ttlMs: 60_000 });
      for (const tag of ["a", "b"]) {
        compat.raw
          .prepare("INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, ?)")
          .run(tag, TAG_GENERATION_EPOCH_SCALE - 1);
      }
      await store.invalidateTags(["a", "b"]);
      await expect(store.tagGenerations?.(["a", "b"])).resolves.toEqual([
        TAG_GENERATION_EPOCH_SCALE + 1,
        TAG_GENERATION_EPOCH_SCALE + 1,
      ]);
    } finally {
      compat.close();
    }
  });
});

describe("sqlite password reset store close", () => {
  it("closes the underlying driver", async () => {
    const dir = tempDir();
    try {
      const store = createSqlitePasswordResetStore({
        credentials: {
          epochColumn: "auth_version",
          initialEpoch: 0,
          passwordHashColumn: "password_hash",
          table: "user_credentials",
          userIdColumn: "user_id",
        },
        path: join(dir, "app.db"),
      });
      store.close();
      await expect(
        store.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
          now: 1000,
          passwordHash: "hash",
          tokenHash: "token",
        }),
      ).rejects.toThrow();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
