import { type RateLimitStore } from "@kamski-js/stores";
import { createSqliteRateLimitStore } from "@kamski-js/stores/sqlite";
import { resolveDatabasePath } from "./shop-db-node.ts";

export function createRateLimitStore(env: unknown = {}): RateLimitStore {
  return createSqliteRateLimitStore({ path: resolveDatabasePath(env as Record<string, string | undefined>) });
}

export function bindRateLimitEnv(_env: unknown, _options?: { production?: boolean }): void {}
