import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { createSqliteDriver, enableWalMode, openSqliteDriver } from "./sqlite.ts";

describe("openSqliteDriver", () => {
  it("creates parent directories and round-trips rows", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-sqlite-")),
      driver = openSqliteDriver(join(root, "nested", "app.db"));
    driver.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)");
    expect(driver.prepare("INSERT INTO items (name) VALUES (?)").run("a")).toBe(1);
    expect(driver.prepare("SELECT name FROM items WHERE id = ?").get(1)).toEqual({ name: "a" });
    expect(driver.prepare("SELECT name FROM items WHERE id = ?").get(2)).toBeUndefined();
    driver.prepare("INSERT INTO items (name) VALUES (?)").run("b");
    expect(driver.prepare("SELECT name FROM items ORDER BY id").all()).toEqual([
      { name: "a" },
      { name: "b" },
    ]);
    driver.close();
  });

  it("opens in-memory databases", () => {
    const driver = openSqliteDriver(":memory:");
    driver.exec("CREATE TABLE items (name TEXT)");
    driver.prepare("INSERT INTO items (name) VALUES (?)").run("x");
    expect(driver.prepare("SELECT name FROM items").get()).toEqual({ name: "x" });
    driver.close();
  });

  it("commits and rolls back transactions", () => {
    const driver = openSqliteDriver(":memory:");
    driver.exec("CREATE TABLE items (name TEXT)");
    driver.transact(() => {
      driver.prepare("INSERT INTO items (name) VALUES (?)").run("kept");
    });
    expect(() => {
      driver.transact(() => {
        driver.prepare("INSERT INTO items (name) VALUES (?)").run("dropped");
        throw new Error("rollback");
      });
    }).toThrow("rollback");
    expect(driver.prepare("SELECT COUNT(*) AS n FROM items").get()).toEqual({ n: 1 });
    driver.close();
  });
});

describe("createSqliteDriver", () => {
  it("wraps an existing connection so stores share one database", () => {
    const db = new DatabaseSync(":memory:"),
      driver = createSqliteDriver(db, "process");
    driver.exec("CREATE TABLE items (name TEXT)");
    driver.prepare("INSERT INTO items (name) VALUES (?)").run("shared");
    expect(db.prepare("SELECT name FROM items").get()).toEqual({ name: "shared" });
    driver.close();
  });
});

describe("enableWalMode", () => {
  it("enables WAL on a real database", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-sqlite-")),
      db = new DatabaseSync(join(root, "app.db"));
    enableWalMode(db);
    const row = db.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
    expect(row.journal_mode).toBe("wal");
    db.close();
  });

  it("rethrows errors that are not lock contention", () => {
    const db = {
      prepare: () => ({
        get: () => {
          throw new Error("disk gone");
        },
      }),
    } as unknown as DatabaseSync;
    expect(() => {
      enableWalMode(db);
    }).toThrow("disk gone");
  });

  it("retries while the database is locked and gives up at the deadline", () => {
    let calls = 0;
    const flaky = {
      prepare: () => ({
        get: () => {
          calls += 1;
          if (calls < 3) {
            throw new Error("database is locked");
          }
          return {};
        },
      }),
    } as unknown as DatabaseSync;
    enableWalMode(flaky, 1000);
    expect(calls).toBe(3);
    const locked = {
      prepare: () => ({
        get: () => {
          throw new Error("database is locked");
        },
      }),
    } as unknown as DatabaseSync;
    expect(() => {
      enableWalMode(locked, 0);
    }).toThrow("database is locked");
  });
});
