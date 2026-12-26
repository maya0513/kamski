import { type RateLimitStore } from "@kamski-js/stores";
import { createSqliteRateLimitStore } from "@kamski-js/stores/sqlite";
import { resolveDatabasePath } from "./shop-db-node.ts";

export function createRateLimitStore(): RateLimitStore {
  return createSqliteRateLimitStore({ path: resolveDatabasePath(process.env) });
}

export function bindRateLimitEnv(_env: unknown): void {}
