import { describe, expect, it } from "vite-plus/test";
import type { D1DatabaseLike } from "@kamski-js/backend";
import type { CachedPage } from "../src/routing/page-cache.ts";
import { createD1PageCacheStore } from "../src/routing/page-cache-d1.ts";
import { createD1Compat, type D1Compat } from "./d1-compat.ts";

function page(title: string): CachedPage {
  return {
    meta: undefined,
    page: { bodyHtml: `<p>${title}</p>`, islands: [] },
    title,
  };
}

function storedKeys(compat: D1Compat): string[] {
  return compat.raw
    .prepare("SELECT key FROM page_cache ORDER BY key")
    .all()
    .map((row) => row.key as string);
}

describe("createD1PageCacheStore persistence", () => {
  it("persists pages across store instances on the same database", async () => {
    const compat = createD1Compat(),
      first = createD1PageCacheStore(compat.db);
    await first.set("a", page("one"), { tags: ["numbers"], ttlMs: 60_000 });
    const second = createD1PageCacheStore(compat.db);
    await expect(second.get("a")).resolves.toEqual(page("one"));
    await second.invalidateTags(["numbers"]);
    await expect(first.get("a")).resolves.toBeUndefined();
    compat.close();
  });

  it("shares the database with other framework tables", async () => {
    const compat = createD1Compat();
    compat.raw.exec(
      "CREATE TABLE sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER)",
    );
    compat.raw.exec(
      "CREATE TABLE kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)",
    );
    compat.raw
      .prepare("INSERT INTO kamski_schema_versions (name, version) VALUES (?, ?)")
      .run("sessions", 1);
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, NULL)")
      .run("s1", JSON.stringify({ userId: "7" }));
    const store = createD1PageCacheStore(compat.db);
    await store.set("a", page("one"), { tags: [], ttlMs: 60_000 });
    expect(compat.raw.prepare("SELECT data FROM sessions WHERE id = ?").get("s1")?.data).toBe(
      JSON.stringify({ userId: "7" }),
    );
    expect(
      compat.raw
        .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
        .get("page_cache")?.version,
    ).toBe(1);
    compat.close();
  });

  it("records the schema version on first use, not on creation", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore(compat.db);
    expect(
      compat.raw
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'page_cache'")
        .get(),
    ).toBeUndefined();
    await store.set("a", page("one"), { tags: [], ttlMs: 60_000 });
    expect(
      compat.raw
        .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
        .get("page_cache")?.version,
    ).toBe(1);
    compat.close();
  });

  it("migrates an unversioned database and keeps its rows", async () => {
    const compat = createD1Compat();
    compat.raw.exec(
      "CREATE TABLE page_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL)",
    );
    compat.raw.exec(
      "CREATE TABLE page_cache_tags (tag TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (tag, key))",
    );
    compat.raw
      .prepare("INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?)")
      .run("a", JSON.stringify(page("one")), Date.now() + 60_000);
    const store = createD1PageCacheStore(compat.db);
    await expect(store.get("a")).resolves.toEqual(page("one"));
    compat.close();
  });

  it("refuses newer and unreadable schema versions", async () => {
    const compat = createD1Compat(),
      first = createD1PageCacheStore(compat.db);
    await first.set("a", page("one"), { tags: [], ttlMs: 60_000 });
    compat.raw
      .prepare("UPDATE kamski_schema_versions SET version = 99 WHERE name = ?")
      .run("page_cache");
    await expect(createD1PageCacheStore(compat.db).get("a")).rejects.toThrow(
      'kamski d1 schema "page_cache" is at version 99, newer than the supported version 1',
    );
    const expectUnreadable = async (version: string | number): Promise<void> => {
      compat.raw
        .prepare("UPDATE kamski_schema_versions SET version = ? WHERE name = ?")
        .run(version, "page_cache");
      await expect(createD1PageCacheStore(compat.db).get("a")).rejects.toThrow(
        `kamski d1 schema "page_cache" has an unreadable version: ${String(version)}`,
      );
    };
    await expectUnreadable("one");
    await expectUnreadable(-1);
    await expectUnreadable(1.5);
    compat.close();
  });

  it("rejects the first operation and retries migration on the next one", async () => {
    const compat = createD1Compat();
    compat.raw.exec("CREATE TABLE kamski_schema_versions (label TEXT)");
    const store = createD1PageCacheStore(compat.db);
    await expect(store.get("a")).rejects.toThrow();
    compat.raw.exec("DROP TABLE kamski_schema_versions");
    await store.set("a", page("one"), { tags: [], ttlMs: 60_000 });
    await expect(store.get("a")).resolves.toEqual(page("one"));
    compat.close();
  });

  it("treats rows it cannot read as missing and removes them with their tags", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore(compat.db);
    await store.set("seed", page("seed"), { tags: [], ttlMs: 60_000 });
    const insert = compat.raw.prepare(
      "INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?)",
    );
    insert.run("blob", new Uint8Array([0, 1, 2]), Date.now() + 60_000);
    insert.run("broken", "{not json", Date.now() + 60_000);
    insert.run("badexpiry", JSON.stringify(page("x")), "soon");
    compat.raw
      .prepare("INSERT INTO page_cache_tags (tag, key) VALUES (?, ?)")
      .run("numbers", "broken");
    await expect(store.get("blob")).resolves.toBeUndefined();
    await expect(store.get("broken")).resolves.toBeUndefined();
    await expect(store.get("badexpiry")).resolves.toBeUndefined();
    expect(storedKeys(compat)).toEqual(["seed"]);
    expect(compat.raw.prepare("SELECT tag, key FROM page_cache_tags").all()).toEqual([]);
    compat.close();
  });
});

describe("createD1PageCacheStore failures", () => {
  it("rolls back the whole batch when a write fails midway", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore(compat.db);
    await store.set("expired", page("old"), { tags: ["numbers"], ttlMs: 0 });
    compat.raw.exec(
      "CREATE TRIGGER refuse_insert BEFORE INSERT ON page_cache BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    await expect(store.set("b", page("two"), { tags: [], ttlMs: 60_000 })).rejects.toThrow(
      "refused",
    );
    expect(storedKeys(compat)).toEqual(["expired"]);
    compat.close();
  });

  it("sweeps expired pages and their tags when a new page is set", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore(compat.db);
    await store.set("a", page("one"), { tags: ["numbers"], ttlMs: 0 });
    await store.set("b", page("two"), { tags: [], ttlMs: 60_000 });
    expect(storedKeys(compat)).toEqual(["b"]);
    expect(compat.raw.prepare("SELECT tag, key FROM page_cache_tags").all()).toEqual([]);
    compat.close();
  });
});

interface GatedDb {
  db: D1DatabaseLike;
  release(): void;
}

function gatedDb(inner: D1DatabaseLike): GatedDb {
  const releases: (() => void)[] = [],
    unwrapped = new WeakMap<object, object>(),
    wait = async (): Promise<void> =>
      new Promise<void>((resolvePromise) => {
        releases.push(resolvePromise);
      }),
    wrap = (statement: ReturnType<D1DatabaseLike["prepare"]>) => {
      const wrapped = {
        bind: (...values: Parameters<typeof statement.bind>) => wrap(statement.bind(...values)),
        first: async <T>() => statement.first<T>(),
        run: async () => {
          await wait();
          return statement.run();
        },
      };
      unwrapped.set(wrapped, statement);
      return wrapped;
    };
  return {
    db: {
      batch: async (statements) => {
        await wait();
        return inner.batch(
          statements.map(
            (statement) =>
              (unwrapped.get(statement) ?? statement) as ReturnType<D1DatabaseLike["prepare"]>,
          ),
        );
      },
      prepare: (sql: string) => wrap(inner.prepare(sql)),
    },
    release: (): void => {
      releases.shift()?.();
    },
  };
}

async function expectPending(promise: Promise<unknown>): Promise<void> {
  let settled = false;
  const observed = promise.then(() => {
    settled = true;
  });
  expect(observed).toBeInstanceOf(Promise);
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 0);
  });
  expect(settled).toBe(false);
}

async function drain<T>(gated: GatedDb, promise: Promise<T>): Promise<T> {
  const state = { settled: false },
    observed = promise.then((value) => {
      state.settled = true;
      return value;
    }),
    pump = async (): Promise<T> => {
      gated.release();
      await new Promise<void>((resolvePromise) => {
        setTimeout(resolvePromise, 0);
      });
      return state.settled ? observed : pump();
    };
  return pump();
}

describe("createD1PageCacheStore awaiting d1 operations", () => {
  it("does not settle set or invalidateTags until d1 settles", async () => {
    const compat = createD1Compat(),
      gated = gatedDb(compat.db),
      store = createD1PageCacheStore(gated.db),
      setting = store.set("a", page("one"), { tags: ["numbers"], ttlMs: 60_000 });
    await expectPending(setting);
    await drain(gated, setting);
    const invalidating = store.invalidateTags(["numbers"]);
    await expectPending(invalidating);
    await drain(gated, invalidating);
    expect(storedKeys(compat)).toEqual([]);
    compat.close();
  });

  it("does not settle cleanup of an unreadable row until d1 settles", async () => {
    const compat = createD1Compat(),
      plain = createD1PageCacheStore(compat.db);
    await plain.set("seed", page("seed"), { tags: [], ttlMs: 60_000 });
    compat.raw
      .prepare("INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?)")
      .run("a", "{not json", Date.now() + 60_000);
    const gated = gatedDb(compat.db),
      store = createD1PageCacheStore(gated.db),
      getting = store.get("a");
    await expectPending(getting);
    await expect(drain(gated, getting)).resolves.toBeUndefined();
    expect(storedKeys(compat)).toEqual(["seed"]);
    compat.close();
  });
});
