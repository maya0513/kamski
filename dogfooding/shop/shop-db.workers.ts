import { drizzle, type RemoteCallback } from "drizzle-orm/sqlite-proxy";
import { createShopDbCore, type ShopDb } from "./shop-db-core.ts";

export type { ShopDb } from "./shop-db-core.ts";

interface D1StatementLike {
  all(): Promise<{ results: Record<string, unknown>[] }>;
  bind(...values: unknown[]): D1StatementLike;
  run(): Promise<unknown>;
}

interface D1Like {
  prepare(sql: string): D1StatementLike;
}

function d1Executor(database: D1Like): RemoteCallback {
  return async (query, params, method) => {
    const statement = database.prepare(query).bind(...params);
    if (method === "run") {
      await statement.run();
      return { rows: [] };
    }
    const { results } = await statement.all();
    const rows = results.map((row) => Object.values(row));
    if (method === "get") {
      return { rows: rows[0] ?? [] };
    }
    return { rows };
  };
}

let bound: ShopDb | null = null;

export function createShopDb(env?: unknown): ShopDb {
  if (bound !== null) {
    return bound;
  }
  const database =
    typeof env === "object" && env !== null ? (env as { DB?: D1Like }).DB : undefined;
  if (database === undefined) {
    throw new Error(
      "the DB d1 binding is missing from the worker env: declare cloudflare.d1Bindings in kamski.config.ts",
    );
  }
  bound = createShopDbCore(drizzle(d1Executor(database)));
  return bound;
}
