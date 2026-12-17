import type { D1DatabaseLike, D1PreparedStatementLike, D1Value } from "@kamski-js/core";
import type { D1Compat } from "./d1-compat.test-helpers.ts";

export interface Gate {
  arm(): void;
  release(): void;
  wait(): Promise<void>;
}

export function createGate(): Gate {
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

export interface GatedDbOptions {
  compat: D1Compat;
  gate: Gate;
  gateBatch?(sqls: readonly string[], batchCount: number): boolean;
  gateRun?(sql: string): boolean;
  preparedSql: string[];
}

export function gatedDb(args: GatedDbOptions): D1DatabaseLike {
  const { compat, gate, preparedSql } = args;
  const wrap = (statement: D1PreparedStatementLike, sql: string): D1PreparedStatementLike =>
    ({
      bind: (...values: D1Value[]): D1PreparedStatementLike => wrap(statement.bind(...values), sql),
      first: async <T>(): Promise<T | null> => statement.first<T>(),
      all: async <T>() => statement.all<T>(),
      params: (statement as { params?: unknown }).params ?? [],
      run: async (): Promise<unknown> => {
        if (args.gateRun?.(sql) === true) {
          await gate.wait();
        }
        return statement.run();
      },
      sql,
    }) as D1PreparedStatementLike;
  let batches = 0;
  return {
    batch: async (statements: D1PreparedStatementLike[]) => {
      batches += 1;
      const sqls = statements.map((statement) => (statement as { sql?: string }).sql ?? "");
      if (args.gateBatch?.(sqls, batches) === true) {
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

export interface QueuedGatedDb {
  db: D1DatabaseLike;
  release(): void;
}

export function queuedGatedDb(inner: D1DatabaseLike): QueuedGatedDb {
  const releases: (() => void)[] = [],
    unwrapped = new WeakMap<object, object>(),
    wait = async (): Promise<void> =>
      new Promise<void>((resolvePromise) => {
        releases.push(resolvePromise);
      }),
    wrap = (statement: ReturnType<D1DatabaseLike["prepare"]>) => {
      const wrapped = {
        bind: (...values: Parameters<typeof statement.bind>) => wrap(statement.bind(...values)),
        first: async <T>() => statement.first<T>(),
        all: async <T>() => statement.all<T>(),
        run: async () => {
          await wait();
          return statement.run();
        },
      };
      unwrapped.set(wrapped, statement);
      return wrapped;
    };
  return {
    db: {
      batch: async (statements) => {
        await wait();
        return inner.batch(
          statements.map(
            (statement) =>
              (unwrapped.get(statement) ?? statement) as ReturnType<D1DatabaseLike["prepare"]>,
          ),
        );
      },
      prepare: (sql: string) => wrap(inner.prepare(sql)),
    },
    release: (): void => {
      releases.shift()?.();
    },
  };
}

export async function drain<T>(gated: QueuedGatedDb, promise: Promise<T>): Promise<T> {
  const state = { settled: false },
    observed = promise.then((value) => {
      state.settled = true;
      return value;
    }),
    pump = async (): Promise<T> => {
      gated.release();
      await new Promise<void>((resolvePromise) => {
        setTimeout(resolvePromise, 0);
      });
      return state.settled ? observed : pump();
    };
  return pump();
}

export function schemaVersion(compat: D1Compat, name: string): unknown {
  return compat.raw.prepare("SELECT version FROM kamski_schema_versions WHERE name = ?").get(name)
    ?.version;
}

export function isMigrationBatch(statements: readonly unknown[], createTableSql: string): boolean {
  return statements.some(
    (statement) =>
      typeof statement === "object" &&
      statement !== null &&
      "sql" in statement &&
      String(statement.sql).includes(createTableSql),
  );
}
