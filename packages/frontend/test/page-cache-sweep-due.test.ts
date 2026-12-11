import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vite-plus/test";
import { cachedPage } from "./page-cache-contract.ts";
import { createD1Compat } from "./d1-compat.ts";
import { createD1PageCacheStore } from "../src/routing/page-cache-d1.ts";
import { createSqlitePageCacheStore } from "../src/sqlite/store.ts";

describe("page cache store expiry sweep when due", () => {
  it("sqlite: sweeps expired entries and their tags, then sweeps again at the next expiry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-sweep-")),
      path = join(dir, "cache.db"),
      first = createSqlitePageCacheStore({ path }),
      now = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      await first.set("a", cachedPage("one"), { tags: ["x"], ttlMs: 1000 });
      await first.set("b", cachedPage("two"), { tags: ["y"], ttlMs: 10_000 });
      first.close();
      const store = createSqlitePageCacheStore({ path });
      now.mockReturnValue(3000);
      await store.set("c", cachedPage("three"), { tags: [], ttlMs: 10_000 });
      await store.set("e", cachedPage("five"), { tags: [], ttlMs: 20_000 });
      const check = new DatabaseSync(path);
      expect(
        check
          .prepare("SELECT key FROM page_cache ORDER BY key")
          .all()
          .map((row) => row.key),
      ).toEqual(["b", "c", "e"]);
      expect(
        check
          .prepare("SELECT tag, key FROM page_cache_tags ORDER BY tag, key")
          .all()
          .map((row) => [row.tag, row.key]),
      ).toEqual([["y", "b"]]);
      expect(
        check
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'page_cache_expires_at'",
          )
          .get()?.name,
      ).toBe("page_cache_expires_at");
      check.close();
      now.mockReturnValue(12_000);
      await store.set("d", cachedPage("four"), { tags: [], ttlMs: 10_000 });
      const recheck = new DatabaseSync(path);
      expect(
        recheck
          .prepare("SELECT key FROM page_cache ORDER BY key")
          .all()
          .map((row) => row.key),
      ).toEqual(["c", "d", "e"]);
      recheck.close();
      store.close();
    } finally {
      now.mockRestore();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("sqlite: tracks expiries observed on set so a later set sweeps them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-sweep-")),
      path = join(dir, "cache.db"),
      store = createSqlitePageCacheStore({ path }),
      now = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      await store.set("a", cachedPage("one"), { tags: [], ttlMs: 1000 });
      now.mockReturnValue(3000);
      await store.set("b", cachedPage("two"), { tags: [], ttlMs: 10_000 });
      const check = new DatabaseSync(path);
      expect(
        check
          .prepare("SELECT key FROM page_cache ORDER BY key")
          .all()
          .map((row) => row.key),
      ).toEqual(["b"]);
      check.close();
      store.close();
    } finally {
      now.mockRestore();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("d1: learns the earliest expiry on first use and sweeps when it becomes due", async () => {
    const compat = createD1Compat(),
      first = createD1PageCacheStore(compat.db),
      now = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      await first.set("a", cachedPage("one"), { tags: ["x"], ttlMs: 1000 });
      await first.set("b", cachedPage("two"), { tags: ["y"], ttlMs: 10_000 });
      const store = createD1PageCacheStore(compat.db);
      now.mockReturnValue(3000);
      await store.set("c", cachedPage("three"), { tags: [], ttlMs: 10_000 });
      expect(
        compat.raw
          .prepare("SELECT key FROM page_cache ORDER BY key")
          .all()
          .map((row) => row.key),
      ).toEqual(["b", "c"]);
      now.mockReturnValue(12_000);
      await store.set("d", cachedPage("four"), { tags: [], ttlMs: 10_000 });
      expect(
        compat.raw
          .prepare("SELECT key FROM page_cache ORDER BY key")
          .all()
          .map((row) => row.key),
      ).toEqual(["c", "d"]);
      expect(
        compat.raw
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'page_cache_expires_at'",
          )
          .get()?.name,
      ).toBe("page_cache_expires_at");
    } finally {
      now.mockRestore();
      compat.close();
    }
  });
});
