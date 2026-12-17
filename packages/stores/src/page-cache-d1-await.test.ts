import type { D1PreparedStatementLike, D1Value } from "@kamski-js/core";
import { describe, expect, it } from "vite-plus/test";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import type { CachedPage } from "./index.ts";
import { createD1PageCacheStore } from "./d1.ts";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";
import { createGate, gatedDb } from "./d1.test-helpers.ts";

const page: CachedPage = {
  meta: undefined,
  page: { bodyHtml: "<p>cached</p>", islands: [] },
  title: "cached",
};

describe("createD1PageCacheStore awaiting d1 operations", () => {
  it("does not settle get until the migration batch settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1PageCacheStore(
        gatedDb({
          compat,
          gate,
          gateBatch: (sqls) =>
            sqls.some((sql) => sql.startsWith("CREATE TABLE IF NOT EXISTS page_cache (")),
          preparedSql,
        }),
      );
    gate.arm();
    const reading = store.get("/a");
    await expectPending(reading);
    gate.release();
    await expect(reading).resolves.toBeUndefined();
    compat.close();
  });

  it("does not settle invalidateTags until the migration batch settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1PageCacheStore(
        gatedDb({
          compat,
          gate,
          gateBatch: (sqls) =>
            sqls.some((sql) => sql.startsWith("CREATE TABLE IF NOT EXISTS page_cache (")),
          preparedSql,
        }),
      );
    gate.arm();
    const invalidating = store.invalidateTags(["t"]);
    await expectPending(invalidating);
    gate.release();
    await invalidating;
    compat.close();
  });

  it("does not re-run applied migrations for a second store instance", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      db = gatedDb({
        compat,
        gate,
        gateBatch: (sqls) =>
          sqls.some((sql) => sql.startsWith("CREATE TABLE IF NOT EXISTS page_cache (")),
        preparedSql,
      }),
      first = createD1PageCacheStore(db);
    await first.set("/a", page, { tags: [], ttlMs: 60_000 });
    preparedSql.length = 0;
    const second = createD1PageCacheStore(db);
    await expect(second.get("/a")).resolves.toEqual(page);
    expect(preparedSql.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS page_cache ("))).toBe(
      false,
    );
    compat.close();
  });

  it("does not settle get of an expired page until the delete settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1PageCacheStore(
        gatedDb({
          compat,
          gate,
          gateBatch: (sqls) =>
            sqls.some((sql) => sql.startsWith("DELETE FROM page_cache WHERE key")),
          preparedSql,
        }),
      );
    await store.set("/seed", page, { tags: [], ttlMs: 60_000 });
    compat.raw
      .prepare("INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?)")
      .run("/old", JSON.stringify(page), Date.now() - 1000);
    gate.arm();
    const reading = store.get("/old");
    await expectPending(reading);
    gate.release();
    await expect(reading).resolves.toBeUndefined();
    compat.close();
  });

  it("does not settle get of an unreadable page until the delete settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1PageCacheStore(
        gatedDb({
          compat,
          gate,
          gateBatch: (sqls) =>
            sqls.some((sql) => sql.startsWith("DELETE FROM page_cache WHERE key")),
          preparedSql,
        }),
      );
    await store.set("/seed", page, { tags: [], ttlMs: 60_000 });
    compat.raw
      .prepare("INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?)")
      .run("/blob", new Uint8Array([0, 1, 2]), Date.now() + 60_000);
    gate.arm();
    const reading = store.get("/blob");
    await expectPending(reading);
    gate.release();
    await expect(reading).resolves.toBeUndefined();
    compat.close();
  });

  it("does not settle first use until the orphan tag cleanup settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      wrap = (statement: D1PreparedStatementLike, sql: string): D1PreparedStatementLike =>
        ({
          bind: (...values: D1Value[]): D1PreparedStatementLike =>
            wrap(statement.bind(...values), sql),
          first: async <T>(): Promise<T | null> => statement.first<T>(),
          all: async <T>() => statement.all<T>(),
          params: (statement as { params?: unknown }).params ?? [],
          run: async (): Promise<unknown> => {
            if (sql.startsWith("DELETE FROM page_cache_tags WHERE key NOT IN")) {
              await gate.wait();
            }
            return statement.run();
          },
          sql,
        }) as D1PreparedStatementLike,
      store = createD1PageCacheStore({
        batch: async (statements) => compat.db.batch(statements as never),
        prepare: (sql: string): D1PreparedStatementLike => wrap(compat.db.prepare(sql), sql),
      });
    gate.arm();
    const reading = store.get("/a");
    await expectPending(reading);
    gate.release();
    await expect(reading).resolves.toBeUndefined();
    compat.close();
  });
});
