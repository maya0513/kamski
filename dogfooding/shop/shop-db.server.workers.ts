import { d1Binding, type D1DatabaseLike, type D1Value } from "@kamski-js/backend";
import { drizzle, type RemoteCallback } from "drizzle-orm/sqlite-proxy";
import { createShopDbCore, type ShopDb } from "./shop-db-core.server.ts";

export type { ShopDb } from "./shop-db-core.server.ts";

function d1Executor(database: D1DatabaseLike): RemoteCallback {
  return async (query, params, method) => {
    const statement = database.prepare(query).bind(...(params as D1Value[]));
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
  bound = createShopDbCore(drizzle(d1Executor(d1Binding(env, "DB"))));
  return bound;
}
