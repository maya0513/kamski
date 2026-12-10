import type { SessionManager } from "@kamski-js/backend";
import { products, users, type Order, type Product, type User } from "./data.ts";
import { bindSessionEnv, sessions, type SessionData } from "./sessions.ts";

export { pageCacheStore } from "./page-cache-store.ts";

export interface AppCtx {
  sessions: SessionManager<SessionData>;
  users: User[];
  products: Product[];
  orders: Order[];
  counters: { noticeVisitors: number; nextOrderSeq: number };
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  return {
    sessions,
    users: users.map((user) => ({ ...user })),
    products: products.map((product) => ({ ...product })),
    orders: [],
    counters: { noticeVisitors: 0, nextOrderSeq: 1 },
  };
}
