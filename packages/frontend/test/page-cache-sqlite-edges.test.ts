import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { enableWalMode, type SqliteDriver } from "../src/sqlite/driver.ts";
import { migrateSqliteSchema } from "../src/sqlite/schema.ts";
import { createSqlitePageCacheStore, type SqlitePageCacheStore } from "../src/sqlite/store.ts";
import { cachedPage } from "./page-cache-contract.ts";

interface TempStore {
  cleanup(): void;
  path: string;
  store: SqlitePageCacheStore;
}

function tempStore(): TempStore {
  const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-edges-")),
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

function rawRows(path: string, sql: string): Record<string, unknown>[] {
  const db = new DatabaseSync(path);
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}

describe("createSqlitePageCacheStore database settings", () => {
  it("opens the database in WAL mode with the tag key index", () => {
    const temp = tempStore();
    try {
      const db = new DatabaseSync(temp.path);
      try {
        expect(db.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");
        expect(
          db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'page_cache_tags_key'",
            )
            .get()?.name,
        ).toBe("page_cache_tags_key");
      } finally {
        db.close();
      }
    } finally {
      temp.cleanup();
    }
  });

  it("waits for a competing writer instead of failing immediately", async () => {
    const temp = tempStore(),
      dir = join(temp.path, ".."),
      ready = join(dir, "locked"),
      script = join(dir, "lock.mjs");
    writeFileSync(
      script,
      [
        'import { writeFileSync } from "node:fs";',
        'import { DatabaseSync } from "node:sqlite";',
        "const db = new DatabaseSync(process.argv[2]);",
        'db.exec("BEGIN IMMEDIATE");',
        'writeFileSync(process.argv[3], "locked");',
        "setTimeout(() => {",
        '  db.exec("COMMIT");',
        "  db.close();",
        "}, 300);",
        "",
      ].join("\n"),
    );
    const child = spawn(process.execPath, [script, temp.path, ready], { stdio: "ignore" }),
      exited = new Promise<void>((resolvePromise) => {
        child.once("exit", () => {
          resolvePromise();
        });
      });
    while (!existsSync(ready)) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
    await temp.store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
    await exited;
    await expect(temp.store.get("a")).resolves.toEqual(cachedPage("one"));
    temp.cleanup();
  });

  it("cannot be used after close", async () => {
    const temp = tempStore();
    await temp.store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
    temp.store.close();
    await expect(temp.store.get("a")).rejects.toThrow();
    await expect(
      temp.store.set("b", cachedPage("two"), { tags: [], ttlMs: 60_000 }),
    ).rejects.toThrow();
    await expect(temp.store.invalidateTags(["numbers"])).rejects.toThrow();
    rmSync(join(temp.path, ".."), { force: true, recursive: true });
  });
});

describe("enableWalMode", () => {
  it("waits out a competing writer on a database that is not in WAL mode yet", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-wal-")),
      path = join(dir, "cache.db"),
      seed = new DatabaseSync(path);
    seed.exec("CREATE TABLE seed (x)");
    seed.close();
    const ready = join(dir, "locked"),
      script = join(dir, "lock.mjs");
    writeFileSync(
      script,
      [
        'import { writeFileSync } from "node:fs";',
        'import { DatabaseSync } from "node:sqlite";',
        "const db = new DatabaseSync(process.argv[2]);",
        'db.exec("BEGIN IMMEDIATE");',
        'db.exec("INSERT INTO seed VALUES (1)");',
        'writeFileSync(process.argv[3], "locked");',
        "setTimeout(() => {",
        '  db.exec("COMMIT");',
        "  db.close();",
        "}, 300);",
        "",
      ].join("\n"),
    );
    const child = spawn(process.execPath, [script, path, ready], { stdio: "ignore" }),
      exited = new Promise<void>((resolvePromise) => {
        child.once("exit", () => {
          resolvePromise();
        });
      });
    while (!existsSync(ready)) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
    const store = createSqlitePageCacheStore({ path });
    await exited;
    const db = new DatabaseSync(path);
    try {
      expect(db.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");
    } finally {
      db.close();
      store.close();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("gives up after the timeout while the database stays locked", () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-wal-")),
      path = join(dir, "cache.db"),
      holder = new DatabaseSync(path);
    holder.exec("CREATE TABLE seed (x)");
    holder.exec("BEGIN IMMEDIATE");
    holder.exec("INSERT INTO seed VALUES (1)");
    const contender = new DatabaseSync(path);
    try {
      expect(() => {
        enableWalMode(contender, 50);
      }).toThrow("database is locked");
    } finally {
      contender.close();
      holder.exec("COMMIT");
      holder.close();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("passes through errors other than a locked database", () => {
    const broken = {
      prepare: (): never => {
        throw new Error("boom");
      },
    };
    expect(() => {
      enableWalMode(broken as never);
    }).toThrow("boom");
  });
});

describe("createSqlitePageCacheStore row cleanup", () => {
  it("removes expired and unreadable entries with their tags on get", async () => {
    const temp = tempStore(),
      db = new DatabaseSync(temp.path);
    const insert = db.prepare("INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?)"),
      insertTag = db.prepare("INSERT INTO page_cache_tags (tag, key) VALUES (?, ?)");
    insert.run("expired", JSON.stringify(cachedPage("old")), Date.now() - 1);
    insert.run("blob", new Uint8Array([0, 1, 2]), Date.now() + 60_000);
    insert.run("broken", "{not json", Date.now() + 60_000);
    insert.run("badexpiry", JSON.stringify(cachedPage("x")), "soon");
    for (const key of ["expired", "blob", "broken", "badexpiry"]) {
      insertTag.run("numbers", key);
    }
    db.close();
    await expect(temp.store.get("expired")).resolves.toBeUndefined();
    await expect(temp.store.get("blob")).resolves.toBeUndefined();
    await expect(temp.store.get("broken")).resolves.toBeUndefined();
    await expect(temp.store.get("badexpiry")).resolves.toBeUndefined();
    expect(rawRows(temp.path, "SELECT key FROM page_cache ORDER BY key")).toEqual([]);
    expect(rawRows(temp.path, "SELECT tag, key FROM page_cache_tags ORDER BY key")).toEqual([]);
    temp.cleanup();
  });

  it("sweeps expired entries on set and orphan tags on open", async () => {
    const temp = tempStore();
    await temp.store.set("a", cachedPage("old"), { tags: ["old"], ttlMs: 0 });
    await temp.store.set("b", cachedPage("keep"), { tags: ["keep"], ttlMs: 60_000 });
    const db = new DatabaseSync(temp.path);
    db.prepare("INSERT INTO page_cache_tags (tag, key) VALUES (?, ?)").run("orphan", "ghost");
    db.close();
    temp.store.close();
    const reopened = createSqlitePageCacheStore({ path: temp.path });
    await reopened.set("c", cachedPage("new"), { tags: ["new"], ttlMs: 60_000 });
    expect(rawRows(temp.path, "SELECT key FROM page_cache ORDER BY key")).toEqual([
      { key: "b" },
      { key: "c" },
    ]);
    expect(rawRows(temp.path, "SELECT tag, key FROM page_cache_tags ORDER BY tag, key")).toEqual([
      { key: "b", tag: "keep" },
      { key: "c", tag: "new" },
    ]);
    await reopened.invalidateTags(["keep"]);
    expect(rawRows(temp.path, "SELECT key FROM page_cache ORDER BY key")).toEqual([{ key: "c" }]);
    expect(rawRows(temp.path, "SELECT tag, key FROM page_cache_tags ORDER BY tag, key")).toEqual([
      { key: "c", tag: "new" },
    ]);
    reopened.close();
    rmSync(join(temp.path, ".."), { force: true, recursive: true });
  });

  it("rolls back a failed write so the next write can proceed", async () => {
    const temp = tempStore(),
      db = new DatabaseSync(temp.path);
    db.exec("DROP TABLE page_cache_tags");
    db.close();
    await expect(
      temp.store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 }),
    ).rejects.toThrow();
    const repair = new DatabaseSync(temp.path);
    repair.exec(
      "CREATE TABLE page_cache_tags (tag TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (tag, key))",
    );
    repair.exec("CREATE INDEX page_cache_tags_key ON page_cache_tags (key)");
    repair.close();
    await temp.store.set("a", cachedPage("one"), { tags: ["numbers"], ttlMs: 60_000 });
    await expect(temp.store.get("a")).resolves.toEqual(cachedPage("one"));
    temp.cleanup();
  });
});

function recordingDriver(
  current: number | undefined,
  failSelect = false,
): { driver: SqliteDriver; execs: string[] } {
  const execs: string[] = [];
  return {
    driver: {
      close: (): void => {},
      exec: (sql: string): void => {
        execs.push(sql);
      },
      prepare: (_sql: string) => ({
        get: (): Record<string, unknown> | undefined => {
          if (failSelect) {
            throw new Error("select failed");
          }
          return current === undefined ? undefined : { version: current };
        },
        run: (): void => {},
      }),
      transact: (work: () => void): void => {
        execs.push("BEGIN IMMEDIATE");
        try {
          work();
          execs.push("COMMIT");
        } catch (error) {
          execs.push("ROLLBACK");
          throw error;
        }
      },
    },
    execs,
  };
}

describe("migrateSqliteSchema for the page cache", () => {
  it("applies only migrations after the recorded version", () => {
    const { driver, execs } = recordingDriver(1);
    migrateSqliteSchema(driver, "page_cache", [["first"], ["second-a", "second-b"]]);
    expect(execs).toEqual([
      "BEGIN IMMEDIATE",
      "CREATE TABLE IF NOT EXISTS kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)",
      "second-a",
      "second-b",
      "COMMIT",
    ]);
  });

  it("rolls back when reading the recorded version fails", () => {
    const { driver, execs } = recordingDriver(undefined, true);
    expect(() => {
      migrateSqliteSchema(driver, "page_cache", [["first"]]);
    }).toThrow("select failed");
    expect(execs.at(-1)).toBe("ROLLBACK");
  });

  it("refuses a negative recorded version", () => {
    const temp = tempStore();
    temp.store.close();
    const db = new DatabaseSync(temp.path);
    db.prepare("UPDATE kamski_schema_versions SET version = -1 WHERE name = ?").run("page_cache");
    db.close();
    expect(() => createSqlitePageCacheStore({ path: temp.path })).toThrow(
      'kamski sqlite schema "page_cache" has an unreadable version: -1',
    );
    rmSync(join(temp.path, ".."), { force: true, recursive: true });
  });
});

describe("createSqlitePageCacheStore expiry sweep skipping", () => {
  it("does not sweep externally expired pages until the tracked expiry is due", async () => {
    const temp = tempStore();
    await temp.store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
    const db = new DatabaseSync(temp.path);
    db.prepare("INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?)").run(
      "expired",
      JSON.stringify(cachedPage("old")),
      Date.now() - 1000,
    );
    db.close();
    await temp.store.set("c", cachedPage("two"), { tags: [], ttlMs: 60_000 });
    expect(rawRows(temp.path, "SELECT key FROM page_cache ORDER BY key")).toEqual([
      { key: "a" },
      { key: "c" },
      { key: "expired" },
    ]);
    await expect(temp.store.get("expired")).resolves.toBeUndefined();
    temp.cleanup();
  });
});
