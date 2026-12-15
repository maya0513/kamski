import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import {
  enableWalMode,
  createSqliteSessionStore,
  openSqliteDriver,
  type SqliteSessionStore,
} from "../src/sqlite.ts";

interface Data {
  userId: string;
}

interface TempStore<T> {
  cleanup(): void;
  path: string;
  store: SqliteSessionStore<T>;
}

function tempStore<T>(): TempStore<T> {
  const dir = mkdtempSync(join(tmpdir(), "kamski-sqlite-")),
    path = join(dir, "sessions.db"),
    store = createSqliteSessionStore<T>({ path });
  return {
    cleanup: (): void => {
      store.close();
      rmSync(dir, { force: true, recursive: true });
    },
    path,
    store,
  };
}

describe("createSqliteSessionStore database settings", () => {
  it("opens the database in WAL mode", () => {
    const temp = tempStore<Data>(),
      db = new DatabaseSync(temp.path);
    try {
      expect(db.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");
    } finally {
      db.close();
      temp.cleanup();
    }
  });

  it("waits for a competing writer instead of failing immediately", async () => {
    const temp = tempStore<Data>(),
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
    await temp.store.set("a", { userId: "7" });
    await exited;
    await expect(temp.store.get("a")).resolves.toEqual({
      data: { userId: "7" },
      expiresAt: undefined,
    });
    temp.cleanup();
  });
});

describe("enableWalMode", () => {
  it("waits out a competing writer on a database that is not in WAL mode yet", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-sqlite-wal-")),
      path = join(dir, "sessions.db"),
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
    const store = createSqliteSessionStore<Data>({ path });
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
    const dir = mkdtempSync(join(tmpdir(), "kamski-sqlite-wal-")),
      path = join(dir, "sessions.db"),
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

describe("openSqliteDriver failures", () => {
  it("closes the database when opening settings fail", () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-sqlite-")),
      path = join(dir, "corrupt.db");
    writeFileSync(path, "not a database at all, plain text");
    expect(() => openSqliteDriver(path)).toThrow("file is not a database");
    rmSync(dir, { force: true, recursive: true });
    expect(existsSync(dir)).toBe(false);
  });
});

describe("migrateSqliteSchema recorded versions", () => {
  it("refuses a negative recorded version", () => {
    const temp = tempStore<Data>();
    temp.store.close();
    const db = new DatabaseSync(temp.path);
    db.prepare("UPDATE kamski_schema_versions SET version = -1 WHERE name = ?").run("sessions");
    db.close();
    expect(() => createSqliteSessionStore<Data>({ path: temp.path })).toThrow(
      'kamski sqlite schema "sessions" version must be a non-negative integer',
    );
    rmSync(join(temp.path, ".."), { force: true, recursive: true });
  });
});
