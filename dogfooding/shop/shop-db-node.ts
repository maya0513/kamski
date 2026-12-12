import type { RemoteCallback } from "drizzle-orm/sqlite-proxy";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export function resolveDatabasePath(env: Record<string, string | undefined>): string {
  if (env.SHOP_DATABASE_PATH !== undefined && env.SHOP_DATABASE_PATH !== "") {
    return env.SHOP_DATABASE_PATH;
  }
  if (env.NODE_ENV === "test") {
    return ":memory:";
  }
  return join(process.cwd(), ".data", "corner-shop.db");
}

export function nodeSqliteExecutor(client: DatabaseSync): RemoteCallback {
  return async (query, params, method) => {
    const statement = client.prepare(query);
    statement.setReturnArrays(true);
    if (method === "run") {
      statement.run(...(params as never[]));
      return { rows: [] };
    }
    if (method === "get") {
      const row = statement.get(...(params as never[])) as unknown[] | undefined;
      return { rows: row ?? [] };
    }
    return { rows: statement.all(...(params as never[])) as unknown as unknown[][] };
  };
}
