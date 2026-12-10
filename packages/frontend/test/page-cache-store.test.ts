import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { KvNamespaceLike } from "@kamski-js/backend";
import {
  createMemoryPageCacheStore,
  type CachedPage,
  type PageCacheStore,
} from "../src/routing/page-cache.ts";
import { createD1PageCacheStore } from "../src/routing/page-cache-d1.ts";
import { createKvPageCacheStore } from "../src/routing/page-cache-kv.ts";
import { createD1Compat } from "./d1-compat.ts";
import { createSqlitePageCacheStore, type SqlitePageCacheStore } from "../src/sqlite/store.ts";

function page(title: string): CachedPage {
  return {
    meta: undefined,
    page: { bodyHtml: `<p>${title}</p>`, islands: [] },
    title,
  };
}

interface StoreHandle {
  cleanup(): void;
  store: PageCacheStore;
}

function describePageCacheStoreContract(label: string, make: () => StoreHandle): void {
  describe(label, () => {
    let handle: StoreHandle;
    beforeEach(() => {
      handle = make();
    });
    afterEach(() => {
      handle.cleanup();
    });

    it("stores, reads, and overwrites pages", async () => {
      const { store } = handle;
      await expect(store.get("a")).resolves.toBeUndefined();
      await store.set("a", page("one"), { tags: ["numbers"], ttlMs: 60_000 });
      await expect(store.get("a")).resolves.toEqual(page("one"));
      await store.set("a", page("two"), { tags: ["numbers"], ttlMs: 60_000 });
      await expect(store.get("a")).resolves.toEqual(page("two"));
    });

    it("expires pages once the ttl has passed", async () => {
      const { store } = handle;
      await store.set("a", page("one"), { tags: [], ttlMs: 0 });
      await expect(store.get("a")).resolves.toBeUndefined();
    });

    it("expires exactly at the ttl boundary and removes the page permanently", async () => {
      const { store } = handle,
        now = vi.spyOn(Date, "now").mockReturnValue(1000);
      try {
        await store.set("a", page("one"), { tags: [], ttlMs: 2000 });
        now.mockReturnValue(2999);
        await expect(store.get("a")).resolves.toEqual(page("one"));
        now.mockReturnValue(3000);
        await expect(store.get("a")).resolves.toBeUndefined();
        now.mockReturnValue(1000);
        await expect(store.get("a")).resolves.toBeUndefined();
      } finally {
        now.mockRestore();
      }
    });

    it("invalidates by tag and keeps other pages", async () => {
      const { store } = handle;
      await store.set("a", page("one"), { tags: ["numbers"], ttlMs: 60_000 });
      await store.set("b", page("two"), { tags: ["other"], ttlMs: 60_000 });
      await store.set("c", page("three"), { tags: ["numbers", "other"], ttlMs: 60_000 });
      await store.invalidateTags(["numbers"]);
      await expect(store.get("a")).resolves.toBeUndefined();
      await expect(store.get("b")).resolves.toEqual(page("two"));
      await expect(store.get("c")).resolves.toBeUndefined();
      await store.invalidateTags(["missing"]);
      await expect(store.get("b")).resolves.toEqual(page("two"));
    });

    it("replaces tags when a page is overwritten", async () => {
      const { store } = handle;
      await store.set("a", page("one"), { tags: ["old"], ttlMs: 60_000 });
      await store.set("b", page("other"), { tags: ["old"], ttlMs: 60_000 });
      await store.set("a", page("two"), { tags: ["new"], ttlMs: 60_000 });
      await store.set("a", page("two"), { tags: ["new"], ttlMs: 60_000 });
      await store.invalidateTags(["old"]);
      await expect(store.get("a")).resolves.toEqual(page("two"));
      await expect(store.get("b")).resolves.toBeUndefined();
      await store.invalidateTags(["new"]);
      await expect(store.get("a")).resolves.toBeUndefined();
    });
  });
}

describePageCacheStoreContract("createMemoryPageCacheStore", () => ({
  cleanup: () => {},
  store: createMemoryPageCacheStore(),
}));

interface FakeKv {
  kv: KvNamespaceLike;
  entries: Map<string, { value: string; expirationTtl: number | undefined }>;
}

function fakeKv(): FakeKv {
  const entries = new Map<string, { value: string; expirationTtl: number | undefined }>();
  return {
    entries,
    kv: {
      delete: async (key: string): Promise<void> => {
        await Promise.resolve();
        entries.delete(key);
      },
      get: async (key: string): Promise<string | null> => {
        await Promise.resolve();
        return entries.get(key)?.value ?? null;
      },
      put: async (
        key: string,
        value: string,
        options?: { expirationTtl?: number },
      ): Promise<void> => {
        await Promise.resolve();
        if (options?.expirationTtl !== undefined && options.expirationTtl < 60) {
          throw new Error("expirationTtl must be at least 60 seconds");
        }
        entries.set(key, { expirationTtl: options?.expirationTtl, value });
      },
    },
  };
}

describePageCacheStoreContract("createKvPageCacheStore", () => ({
  cleanup: () => {},
  store: createKvPageCacheStore(fakeKv().kv),
}));

describePageCacheStoreContract("createD1PageCacheStore", () => {
  const compat = createD1Compat();
  return {
    cleanup: () => {
      compat.close();
    },
    store: createD1PageCacheStore(compat.db),
  };
});

describe("createKvPageCacheStore", () => {
  it("does not extend a short ttl to the kv minimum", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    await store.set("a", page("one"), { tags: [], ttlMs: 1 });
    expect(entries.get("page-cache:entry:a")?.expirationTtl).toBe(60);
    await new Promise<void>((resolvePromise) => {
      setTimeout(resolvePromise, 10);
    });
    await expect(store.get("a")).resolves.toBeUndefined();
  });

  it("uses a custom prefix and rounds the kv ttl up", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv, { prefix: "pc:" });
    await store.set("a", page("one"), { tags: [], ttlMs: 61_200 });
    expect(entries.get("pc:entry:a")?.expirationTtl).toBe(62);
  });

  it("drops tag index entries that point at missing pages", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    entries.set("page-cache:tag:stale", {
      expirationTtl: undefined,
      value: JSON.stringify(["ghost"]),
    });
    await store.invalidateTags(["stale"]);
    expect(entries.size).toBe(0);
  });

  it("treats unreadable entries and tag indexes as missing and removes them", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    entries.set("page-cache:entry:broken", { expirationTtl: undefined, value: "{not json" });
    entries.set("page-cache:entry:scalar", { expirationTtl: undefined, value: "42" });
    entries.set("page-cache:entry:badshape", {
      expirationTtl: undefined,
      value: JSON.stringify({ expiresAt: "soon", tags: [], value: page("x") }),
    });
    entries.set("page-cache:tag:broken", { expirationTtl: undefined, value: "{not json" });
    entries.set("page-cache:tag:scalar", { expirationTtl: undefined, value: "42" });
    entries.set("page-cache:tag:baditems", {
      expirationTtl: undefined,
      value: JSON.stringify([1]),
    });
    await expect(store.get("broken")).resolves.toBeUndefined();
    await expect(store.get("scalar")).resolves.toBeUndefined();
    await expect(store.get("badshape")).resolves.toBeUndefined();
    await store.invalidateTags(["broken", "scalar", "baditems"]);
    expect(entries.size).toBe(0);
  });
});

interface TempStore {
  cleanup(): void;
  path: string;
  store: SqlitePageCacheStore;
}

function tempStore(): TempStore {
  const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-")),
    path = join(dir, "cache.db"),
    store = createSqlitePageCacheStore({ path });
  return {
    cleanup: (): void => {
      store.close();
      rmSync(dir, { force: true, recursive: true });
    },
    path,
    store,
  };
}

describePageCacheStoreContract("createSqlitePageCacheStore", () => {
  const temp = tempStore();
  return {
    cleanup: () => {
      temp.cleanup();
    },
    store: temp.store,
  };
});

describe("createSqlitePageCacheStore persistence", () => {
  it("persists pages across store instances on the same file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-"));
    try {
      const path = join(dir, "cache.db"),
        first = createSqlitePageCacheStore({ path });
      await first.set("a", page("one"), { tags: ["numbers"], ttlMs: 60_000 });
      first.close();
      const second = createSqlitePageCacheStore({ path });
      await expect(second.get("a")).resolves.toEqual(page("one"));
      second.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("shares the file with other framework tables", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-"));
    try {
      const path = join(dir, "app.db"),
        db = new DatabaseSync(path);
      db.exec(
        "CREATE TABLE sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER)",
      );
      db.exec(
        "CREATE TABLE kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)",
      );
      db.prepare("INSERT INTO kamski_schema_versions (name, version) VALUES (?, ?)").run(
        "sessions",
        1,
      );
      db.prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, NULL)").run(
        "s1",
        JSON.stringify({ userId: "7" }),
      );
      db.close();
      const store = createSqlitePageCacheStore({ path });
      await store.set("a", page("one"), { tags: [], ttlMs: 60_000 });
      store.close();
      const check = new DatabaseSync(path);
      try {
        expect(check.prepare("SELECT data FROM sessions WHERE id = ?").get("s1")?.data).toBe(
          JSON.stringify({ userId: "7" }),
        );
        expect(
          check
            .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
            .get("page_cache")?.version,
        ).toBe(1);
      } finally {
        check.close();
      }
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("migrates an unversioned database and keeps its rows", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-"));
    try {
      const path = join(dir, "cache.db"),
        db = new DatabaseSync(path);
      db.exec(
        "CREATE TABLE page_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL)",
      );
      db.exec(
        "CREATE TABLE page_cache_tags (tag TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (tag, key))",
      );
      db.prepare("INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?)").run(
        "a",
        JSON.stringify(page("one")),
        Date.now() + 60_000,
      );
      db.close();
      const store = createSqlitePageCacheStore({ path });
      await expect(store.get("a")).resolves.toEqual(page("one"));
      store.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("refuses newer and unreadable schema versions", () => {
    const temp = tempStore();
    temp.store.close();
    const db = new DatabaseSync(temp.path);
    db.prepare("UPDATE kamski_schema_versions SET version = 99 WHERE name = ?").run("page_cache");
    db.close();
    expect(() => createSqlitePageCacheStore({ path: temp.path })).toThrow(
      'kamski sqlite schema "page_cache" is at version 99, newer than the supported version 1',
    );
    const db2 = new DatabaseSync(temp.path);
    db2
      .prepare("UPDATE kamski_schema_versions SET version = ? WHERE name = ?")
      .run("one", "page_cache");
    db2.close();
    expect(() => createSqlitePageCacheStore({ path: temp.path })).toThrow(
      'kamski sqlite schema "page_cache" has an unreadable version: one',
    );
    rmSync(join(temp.path, ".."), { force: true, recursive: true });
  });

  it("rolls back and rethrows when migration cannot proceed", () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-"));
    try {
      const path = join(dir, "cache.db"),
        db = new DatabaseSync(path);
      db.exec("CREATE TABLE kamski_schema_versions (label TEXT)");
      db.close();
      expect(() => createSqlitePageCacheStore({ path })).toThrow();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("treats rows it cannot read as missing and removes them", async () => {
    const temp = tempStore(),
      db = new DatabaseSync(temp.path);
    db.prepare("INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?)").run(
      "blob",
      new Uint8Array([0, 1, 2]),
      Date.now() + 60_000,
    );
    db.prepare("INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?)").run(
      "broken",
      "{not json",
      Date.now() + 60_000,
    );
    db.prepare("INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?)").run(
      "badexpiry",
      JSON.stringify(page("x")),
      "soon",
    );
    db.close();
    await expect(temp.store.get("blob")).resolves.toBeUndefined();
    await expect(temp.store.get("broken")).resolves.toBeUndefined();
    await expect(temp.store.get("badexpiry")).resolves.toBeUndefined();
    temp.cleanup();
  });
});

describe("createSqlitePageCacheStore failures", () => {
  it("rolls back and rethrows when a write fails midway", async () => {
    const temp = tempStore(),
      db = new DatabaseSync(temp.path);
    db.exec("DROP TABLE page_cache_tags");
    db.close();
    await expect(temp.store.set("a", page("one"), { tags: [], ttlMs: 60_000 })).rejects.toThrow();
    temp.cleanup();
  });
});
