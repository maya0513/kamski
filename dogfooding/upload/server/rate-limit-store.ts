import { type RateLimitStore } from "@kamski-js/stores";
import { createSqliteRateLimitStore } from "@kamski-js/stores/sqlite";
import { join } from "node:path";

export function createRateLimitStore(): RateLimitStore {
  return createSqliteRateLimitStore({
    path:
      process.env.NODE_ENV === "test" ? ":memory:" : join(process.cwd(), ".data", "sessions.db"),
  });
}

export function bindRateLimitEnv(_env: unknown): void {}
