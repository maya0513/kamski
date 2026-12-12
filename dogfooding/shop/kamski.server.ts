import type { SessionManager } from "@kamski-js/backend";
import { products, users, type Order, type Product, type User } from "./data.ts";
import { createLoginRateLimiter, type LoginRateLimiter } from "./login-rate-limit.ts";
import { verifyCredentialPassword } from "./passwords.ts";
import { bindSessionEnv, sessions, type SessionData } from "./sessions.ts";

export { pageCacheStore } from "./page-cache-store.ts";

export interface AppCtx {
  loginRateLimiter: LoginRateLimiter;
  sessions: SessionManager<SessionData>;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
  products: Product[];
  orders: Order[];
  counters: { noticeVisitors: number; nextOrderSeq: number };
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  return {
    loginRateLimiter: createLoginRateLimiter(),
    sessions,
    users: users.map((user) => ({ ...user })),
    products: products.map((product) => ({ ...product })),
    orders: [],
    counters: { noticeVisitors: 0, nextOrderSeq: 1 },
    verifyPassword: (user, password) => verifyCredentialPassword(user, password, env),
  };
}
