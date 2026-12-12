import { describe, expect, it } from "vite-plus/test";
import type { D1DatabaseLike } from "@kamski-js/backend";
import { createD1PageCacheStore } from "../src/routing/page-cache-d1.ts";
import { createD1Compat, type D1Compat } from "./d1-compat.ts";
import { cachedPage } from "./page-cache-contract.ts";

function schemaVersion(compat: D1Compat): unknown {
  return compat.raw
    .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
    .get("page_cache")?.version;
}

function isMigrationBatch(statements: readonly unknown[]): boolean {
  return statements.some(
    (statement) =>
      typeof statement === "object" &&
      statement !== null &&
      "sql" in statement &&
      String(statement.sql).includes("CREATE TABLE IF NOT EXISTS page_cache ("),
  );
}

describe("createD1PageCacheStore concurrent initialization", () => {
  it("initializes once across instances sharing one database", async () => {
    const compat = createD1Compat(),
      first = createD1PageCacheStore(compat.db),
      second = createD1PageCacheStore(compat.db),
      third = createD1PageCacheStore(compat.db);
    await Promise.all([
      first.set("a", cachedPage("one"), { tags: ["numbers"], ttlMs: 60_000 }),
      second.set("b", cachedPage("two"), { tags: ["numbers"], ttlMs: 60_000 }),
      third.get("a"),
    ]);
    await expect(first.get("b")).resolves.toEqual(cachedPage("two"));
    expect(schemaVersion(compat)).toBe(3);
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
              throw new Error("table page_cache already exists");
            }
          }
          return compat.db.batch(statements as never);
        },
        prepare: (sql: string) => compat.db.prepare(sql),
      },
      first = createD1PageCacheStore(db),
      second = createD1PageCacheStore(db);
    await Promise.all([
      first.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 }),
      second.set("b", cachedPage("two"), { tags: [], ttlMs: 60_000 }),
    ]);
    await expect(second.get("a")).resolves.toEqual(cachedPage("one"));
    expect(schemaVersion(compat)).toBe(3);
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
      store = createD1PageCacheStore(db);
    await expect(store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 })).rejects.toThrow(
      "migration refused",
    );
    failMigration = false;
    await store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
    await expect(store.get("a")).resolves.toEqual(cachedPage("one"));
    expect(schemaVersion(compat)).toBe(3);
    compat.close();
  });

  it("keeps a newer recorded version written by another instance during migration", async () => {
    const compat = createD1Compat();
    compat.raw.exec(
      "CREATE TABLE page_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL)",
    );
    compat.raw.exec(
      "CREATE TABLE page_cache_tags (tag TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (tag, key))",
    );
    compat.raw.exec(
      "CREATE TABLE kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)",
    );
    compat.raw
      .prepare("INSERT INTO kamski_schema_versions (name, version) VALUES (?, ?)")
      .run("page_cache", 1);
    const db: D1DatabaseLike = {
        batch: async (statements) => {
          compat.raw
            .prepare("UPDATE kamski_schema_versions SET version = 99 WHERE name = ?")
            .run("page_cache");
          return compat.db.batch(statements as never);
        },
        prepare: (sql: string) => compat.db.prepare(sql),
      },
      store = createD1PageCacheStore(db);
    await store.set("a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
    expect(schemaVersion(compat)).toBe(99);
    compat.close();
  });
});
