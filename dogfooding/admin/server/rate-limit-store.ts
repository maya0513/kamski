import { type RateLimitStore } from "@kamski-js/stores";
import { createSqliteRateLimitStore } from "@kamski-js/stores/sqlite";
import { join } from "node:path";

export function createRateLimitStore(
  env: unknown = {},
): RateLimitStore {
  return createSqliteRateLimitStore({
    path: (env as Record<string, string | undefined>).NODE_ENV === "test" ? ":memory:" : join(process.cwd(), ".data", "sessions.db"),
  });
}

export function bindRateLimitEnv(_env: unknown, _options?: { production?: boolean }): void {}
