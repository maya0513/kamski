import { defineServer } from "@kamski-js/frontend";
import { createMemoryRateLimitStore, type RateLimitStore } from "@kamski-js/stores";
import { type SessionManager } from "@kamski-js/auth";
import { products, users, type Product, type User } from "./server/data.ts";
import { verifyCredentialPassword } from "./server/passwords.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";
import { createShopDb, type ShopDb } from "./server/shop-db.ts";

import { pageCacheStore } from "./server/page-cache-store.ts";

class Counters {
  public noticeVisitors = 0;
}

export interface AppCtx {
  counters: Counters;
  db: ShopDb;
  rateLimitStore: RateLimitStore;
  products: Product[];
  sessions: SessionManager<SessionData>;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  return {
    counters: new Counters(),
    db: createShopDb(env),
    rateLimitStore: createMemoryRateLimitStore({ maxEntries: 1000 }),
    products: products.map((product) => ({ ...product })),
    sessions,
    users: users.map((user) => ({ ...user })),
    verifyPassword: (user, password) => verifyCredentialPassword(user, password, env),
  };
}

export default defineServer<AppCtx>({ createCtx, pageCacheStore });
