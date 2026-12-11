import type { D1DatabaseLike, D1PreparedStatementLike, D1Value } from "@kamski-js/backend";
import { describe, expect, it } from "vite-plus/test";
import { createD1Compat, type D1Compat } from "./d1-compat.ts";
import type { CachedPage } from "../src/routing/page-cache.ts";
import { createD1PageCacheStore } from "../src/routing/page-cache-d1.ts";

const page: CachedPage = {
  meta: undefined,
  page: { bodyHtml: "<p>cached</p>", islands: [] },
  title: "cached",
};

interface Gate {
  arm(): void;
  release(): void;
  wait(): Promise<void>;
}

function createGate(): Gate {
  let gate: Promise<void> | null = null,
    open: (() => void) | null = null;
  return {
    arm: (): void => {
      gate = new Promise<void>((resolvePromise) => {
        open = resolvePromise;
      });
    },
    release: (): void => {
      open?.();
      gate = null;
      open = null;
    },
    wait: async (): Promise<void> => {
      if (gate !== null) {
        await gate;
      }
    },
  };
}

async function expectPending(promise: Promise<unknown>): Promise<void> {
  let settled = false;
  const observed = promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  expect(observed).toBeInstanceOf(Promise);
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 10);
  });
  expect(settled).toBe(false);
}

function gatedDb(args: {
  compat: D1Compat;
  gate: Gate;
  gateBatchSql: string | null;
  preparedSql: string[];
}): D1DatabaseLike {
  const { compat, gate, gateBatchSql, preparedSql } = args;
  const wrap = (statement: D1PreparedStatementLike, sql: string): D1PreparedStatementLike =>
    ({
      bind: (...values: D1Value[]): D1PreparedStatementLike => wrap(statement.bind(...values), sql),
      first: async <T>(): Promise<T | null> => statement.first<T>(),
      params: (statement as { params?: unknown }).params ?? [],
      run: async (): Promise<unknown> => statement.run(),
      sql,
    }) as D1PreparedStatementLike;
  let batches = 0;
  return {
    batch: async (statements: D1PreparedStatementLike[]) => {
      batches += 1;
      const sqls = statements.map((statement) => (statement as { sql?: string }).sql ?? "");
      if (
        gateBatchSql === null ? batches === 1 : sqls.some((sql) => sql.startsWith(gateBatchSql))
      ) {
        await gate.wait();
      }
      return compat.db.batch(statements as never);
    },
    prepare: (sql: string): D1PreparedStatementLike => {
      preparedSql.push(sql);
      return wrap(compat.db.prepare(sql), sql);
    },
  };
}

describe("createD1PageCacheStore awaiting d1 operations", () => {
  it("does not settle get until the migration batch settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1PageCacheStore(
        gatedDb({
          compat,
          gate,
          gateBatchSql: "CREATE TABLE IF NOT EXISTS page_cache (",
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
          gateBatchSql: "CREATE TABLE IF NOT EXISTS page_cache (",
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
        gateBatchSql: "CREATE TABLE IF NOT EXISTS page_cache (",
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
        gatedDb({ compat, gate, gateBatchSql: "DELETE FROM page_cache WHERE key", preparedSql }),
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
        gatedDb({ compat, gate, gateBatchSql: "DELETE FROM page_cache WHERE key", preparedSql }),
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
