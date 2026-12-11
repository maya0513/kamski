import { describe, expect, it } from "vite-plus/test";
import {
  createD1SessionStore,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1Value,
} from "../src/index.ts";
import { createD1Compat, type D1Compat } from "./d1-compat.ts";

interface Data {
  userId: string;
}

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
  shouldGate(sql: string): boolean;
  preparedSql: string[];
}): D1DatabaseLike {
  const { compat, gate, preparedSql } = args;
  const wrap = (statement: D1PreparedStatementLike, sql: string): D1PreparedStatementLike =>
    ({
      bind: (...values: D1Value[]): D1PreparedStatementLike => wrap(statement.bind(...values), sql),
      params: (statement as { params?: unknown }).params ?? [],
      sql,
      first: async <T>(): Promise<T | null> => statement.first<T>(),
      run: async (): Promise<unknown> => {
        if (args.shouldGate(sql)) {
          await gate.wait();
        }
        return statement.run();
      },
    }) as D1PreparedStatementLike;
  let batches = 0;
  return {
    batch: async (statements: D1PreparedStatementLike[]): Promise<unknown[]> => {
      batches += 1;
      if (batches === 1) {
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

describe("createD1SessionStore awaiting d1 operations", () => {
  it("does not settle the first operation until the migration batch settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1SessionStore<Data>(
        gatedDb({ compat, gate, preparedSql, shouldGate: () => false }),
      );
    gate.arm();
    const setting = store.set("a", { userId: "7" });
    await expectPending(setting);
    gate.release();
    await setting;
    await expect(store.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    compat.close();
  });

  it("does not re-run applied migrations for a second store instance", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      db = gatedDb({ compat, gate, preparedSql, shouldGate: () => false }),
      first = createD1SessionStore<Data>(db);
    await first.set("a", { userId: "7" });
    preparedSql.length = 0;
    const second = createD1SessionStore<Data>(db);
    await expect(second.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    expect(preparedSql.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS sessions"))).toBe(
      false,
    );
    compat.close();
  });

  it("does not settle get of an expired row until the delete settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1SessionStore<Data>(
        gatedDb({
          compat,
          gate,
          preparedSql,
          shouldGate: (sql) => sql.startsWith("DELETE FROM sessions WHERE id"),
        }),
      );
    await store.set("seed", { userId: "0" });
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?)")
      .run("old", JSON.stringify({ userId: "7" }), Date.now() - 1000);
    gate.arm();
    const reading = store.get("old");
    await expectPending(reading);
    gate.release();
    await expect(reading).resolves.toBeUndefined();
    compat.close();
  });

  it("does not settle get of an unreadable row until the delete settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1SessionStore<Data>(
        gatedDb({
          compat,
          gate,
          preparedSql,
          shouldGate: (sql) => sql.startsWith("DELETE FROM sessions WHERE id"),
        }),
      );
    await store.set("seed", { userId: "0" });
    compat.raw
      .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, NULL)")
      .run("blob", new Uint8Array([0, 1, 2]));
    gate.arm();
    const reading = store.get("blob");
    await expectPending(reading);
    gate.release();
    await expect(reading).resolves.toBeUndefined();
    compat.close();
  });
});
