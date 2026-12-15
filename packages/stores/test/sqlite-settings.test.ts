import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { enableWalMode, createSqliteSessionStore, openSqliteDriver } from "../src/sqlite.ts";
import { journalMode, lockDatabase, tempSessionStore } from "./sqlite-helpers.ts";

interface Data {
  userId: string;
}

describe("createSqliteSessionStore database settings", () => {
  it("opens the database in WAL mode", () => {
    const temp = tempSessionStore<Data>();
    try {
      expect(journalMode(temp.path)).toBe("wal");
    } finally {
      temp.cleanup();
    }
  });

  it("waits for a competing writer instead of failing immediately", async () => {
    const temp = tempSessionStore<Data>(),
      exited = lockDatabase(temp.path, join(temp.path, ".."), false);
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
    const exited = lockDatabase(path, dir, true);
    const store = createSqliteSessionStore<Data>({ path });
    await exited;
    try {
      expect(journalMode(path)).toBe("wal");
    } finally {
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
    const temp = tempSessionStore<Data>();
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
