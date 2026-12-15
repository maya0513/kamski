import { describe, expect, it } from "vite-plus/test";
import { createD1SessionStore } from "../src/d1.ts";
import type { D1DatabaseLike } from "@kamski-js/core";
import { createD1Compat, type D1Compat } from "./d1-compat.ts";

interface Data {
  userId: string;
}

function schemaVersion(compat: D1Compat): unknown {
  return compat.raw
    .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
    .get("sessions")?.version;
}

function isMigrationBatch(statements: readonly unknown[]): boolean {
  return statements.some(
    (statement) =>
      typeof statement === "object" &&
      statement !== null &&
      "sql" in statement &&
      String(statement.sql).includes("CREATE TABLE IF NOT EXISTS sessions"),
  );
}

describe("createD1SessionStore concurrent initialization", () => {
  it("initializes once across instances sharing one database", async () => {
    const compat = createD1Compat(),
      first = createD1SessionStore<Data>(compat.db),
      second = createD1SessionStore<Data>(compat.db),
      third = createD1SessionStore<Data>(compat.db);
    await Promise.all([
      first.set("a", { userId: "7" }),
      second.set("b", { userId: "8" }),
      third.get("a"),
    ]);
    await expect(first.get("b")).resolves.toEqual({ data: { userId: "8" }, expiresAt: undefined });
    expect(schemaVersion(compat)).toBe(2);
    compat.close();
  });

  it("accepts a migration another instance completed while its own batch failed", async () => {
    const compat = createD1Compat();
    let migrationBatches = 0;
    const db: D1DatabaseLike = {
        batch: async (statements) => {
          if (isMigrationBatch(statements)) {
            migrationBatches += 1;
            if (migrationBatches === 2) {
              throw new Error("table sessions already exists");
            }
          }
          return compat.db.batch(statements as never);
        },
        prepare: (sql: string) => compat.db.prepare(sql),
      },
      first = createD1SessionStore<Data>(db),
      second = createD1SessionStore<Data>(db);
    await Promise.all([first.set("a", { userId: "7" }), second.set("b", { userId: "8" })]);
    await expect(second.get("a")).resolves.toEqual({
      data: { userId: "7" },
      expiresAt: undefined,
    });
    expect(schemaVersion(compat)).toBe(2);
    compat.close();
  });

  it("surfaces a migration failure while the schema stays unmigrated and retries later", async () => {
    const compat = createD1Compat();
    let failMigration = true;
    const db: D1DatabaseLike = {
        batch: async (statements) => {
          if (failMigration && isMigrationBatch(statements)) {
            throw new Error("migration refused");
          }
          return compat.db.batch(statements as never);
        },
        prepare: (sql: string) => compat.db.prepare(sql),
      },
      store = createD1SessionStore<Data>(db);
    await expect(store.set("a", { userId: "7" })).rejects.toThrow("migration refused");
    failMigration = false;
    await store.set("a", { userId: "7" });
    await expect(store.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    expect(schemaVersion(compat)).toBe(2);
    compat.close();
  });

  it("keeps a newer recorded version written by another instance during migration", async () => {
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
    const db: D1DatabaseLike = {
        batch: async (statements) => {
          compat.raw
            .prepare("UPDATE kamski_schema_versions SET version = 99 WHERE name = ?")
            .run("sessions");
          return compat.db.batch(statements as never);
        },
        prepare: (sql: string) => compat.db.prepare(sql),
      },
      store = createD1SessionStore<Data>(db);
    await store.set("a", { userId: "7" });
    expect(schemaVersion(compat)).toBe(99);
    compat.close();
  });
});
