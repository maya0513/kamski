import type { RateLimitDecision, RateLimitStore } from "./rate-limit-store.ts";
import {
  assertRateLimitKey,
  assertRateLimitOptions,
  assertRateLimitRecordOptions,
  consumeRateLimitWindow,
  peekRateLimitWindow,
  recordRateLimitWindow,
} from "./rate-limit-window.ts";
import type { SqliteDriver } from "./sqlite-driver.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";

export const RATE_LIMIT_MIGRATIONS: readonly (readonly string[])[] = [
  ["CREATE TABLE IF NOT EXISTS rate_limits (key TEXT NOT NULL, expires_at INTEGER NOT NULL)"],
  [
    "CREATE INDEX IF NOT EXISTS rate_limits_key_expires_at ON rate_limits (key, expires_at)",
    "CREATE INDEX IF NOT EXISTS rate_limits_expires_at ON rate_limits (expires_at)",
  ],
];

export type SqliteRateLimitStore = RateLimitStore & { close(): void };

export function createSqliteRateLimitStore(options: { path: string }): SqliteRateLimitStore {
  const driver: SqliteDriver = openMigratedSqliteDriver(
    options.path,
    "rate_limits",
    RATE_LIMIT_MIGRATIONS,
  );
  const expiriesOf = (key: string): number[] =>
    driver
      .prepare("SELECT expires_at FROM rate_limits WHERE key = ? ORDER BY expires_at")
      .all(key)
      .map((row) => row.expires_at as number);
  const replace = (key: string, expiries: readonly number[]): void => {
    driver.prepare("DELETE FROM rate_limits WHERE key = ?").run(key);
    for (const expiresAt of expiries) {
      driver.prepare("INSERT INTO rate_limits (key, expires_at) VALUES (?, ?)").run(key, expiresAt);
    }
  };
  const sweep = (now: number): void => {
    driver.prepare("DELETE FROM rate_limits WHERE expires_at <= ?").run(now);
  };
  return {
    close: (): void => {
      driver.close();
    },
    consume: async (key, consumeOptions): Promise<RateLimitDecision> => {
      assertRateLimitKey(key);
      assertRateLimitOptions(consumeOptions);
      let decision: RateLimitDecision | undefined;
      driver.transact(() => {
        sweep(consumeOptions.now);
        const result = consumeRateLimitWindow(expiriesOf(key), consumeOptions);
        replace(key, result.state);
        ({ decision } = result);
      });
      return decision as RateLimitDecision;
    },
    peek: async (key, peekOptions): Promise<RateLimitDecision> => {
      assertRateLimitKey(key);
      assertRateLimitOptions(peekOptions);
      let decision: RateLimitDecision | undefined;
      driver.transact(() => {
        const result = peekRateLimitWindow(expiriesOf(key), peekOptions);
        replace(key, result.state);
        ({ decision } = result);
      });
      return decision as RateLimitDecision;
    },
    record: async (key, recordOptions): Promise<void> => {
      assertRateLimitKey(key);
      assertRateLimitRecordOptions(recordOptions);
      driver.transact(() => {
        sweep(recordOptions.now);
        replace(key, recordRateLimitWindow(expiriesOf(key), recordOptions));
      });
    },
    reset: async (key): Promise<void> => {
      assertRateLimitKey(key);
      driver.prepare("DELETE FROM rate_limits WHERE key = ?").run(key);
    },
    scope: driver.scope,
  };
}
