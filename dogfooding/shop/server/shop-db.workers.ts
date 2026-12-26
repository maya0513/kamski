import { d1Binding, type D1DatabaseLike, type D1Value } from "@kamski-js/backend";
import {
  createD1MailOutboxStore,
  createD1PasswordChangeStore,
  createD1PasswordResetStore,
} from "@kamski-js/stores/d1";
import { drizzle, type RemoteCallback } from "drizzle-orm/sqlite-proxy";
import {
  createShopDbCore,
  shopCredentialTable,
  type ShopDatabase,
  type ShopDb,
} from "./shop-db-core.ts";

export type { ShopDatabase, ShopDb } from "./shop-db-core.ts";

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

let bound: ShopDatabase | null = null;

export function createShopDb(env?: unknown): ShopDatabase {
  if (bound !== null) {
    return bound;
  }
  const database = d1Binding(env, "DB");
  bound = {
    db: createShopDbCore(drizzle(d1Executor(database))),
    mailOutbox: createD1MailOutboxStore(database),
    passwordChange: createD1PasswordChangeStore(database, {
      credentials: shopCredentialTable,
    }),
    passwordReset: createD1PasswordResetStore(database, {
      credentials: shopCredentialTable,
    }),
  };
  return bound;
}
