import { defineServer } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/backend";
import { products, users, type Product, type User } from "./data.ts";
import { createLoginRateLimiter, type LoginRateLimiter } from "./login-rate-limit.ts";
import { verifyCredentialPassword } from "./passwords.ts";
import { bindSessionEnv, sessions, type SessionData } from "./sessions.ts";
import { createShopDb, type ShopDb } from "./shop-db.ts";

export { pageCacheStore } from "./page-cache-store.ts";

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
