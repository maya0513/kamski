import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { createSqliteSessionStore, type SqliteSessionStore } from "../src/sqlite/store.ts";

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

describe("migrateSqliteSchema recorded versions", () => {
  it("refuses a negative recorded version", () => {
    const temp = tempStore<Data>();
    temp.store.close();
    const db = new DatabaseSync(temp.path);
    db.prepare("UPDATE kamski_schema_versions SET version = -1 WHERE name = ?").run("sessions");
    db.close();
    expect(() => createSqliteSessionStore<Data>({ path: temp.path })).toThrow(
      'kamski sqlite schema "sessions" has an unreadable version: -1',
    );
    rmSync(join(temp.path, ".."), { force: true, recursive: true });
  });
});
