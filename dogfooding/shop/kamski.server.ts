import { defineServer } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/backend";
import { products, users, type Product, type User } from "./data.server.ts";
import { createLoginRateLimiter, type LoginRateLimiter } from "./login-rate-limit.server.ts";
import { verifyCredentialPassword } from "./passwords.server.ts";
import { bindSessionEnv, sessions, type SessionData } from "./sessions.server.ts";
import { createShopDb, type ShopDb } from "./shop-db.server.ts";

import { pageCacheStore } from "./page-cache-store.server.ts";

export interface AppCtx {
  counters: { noticeVisitors: number };
  db: ShopDb;
  loginRateLimiter: LoginRateLimiter;
  products: Product[];
  sessions: SessionManager<SessionData>;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  return {
    counters: { noticeVisitors: 0 },
    db: createShopDb(env),
    loginRateLimiter: createLoginRateLimiter(),
    products: products.map((product) => ({ ...product })),
    sessions,
    users: users.map((user) => ({ ...user })),
    verifyPassword: (user, password) => verifyCredentialPassword(user, password, env),
  };
}

export default defineServer<AppCtx>({ createCtx, pageCacheStore });
