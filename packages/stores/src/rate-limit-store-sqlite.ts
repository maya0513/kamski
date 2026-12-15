import { ExpiryTracker } from "./expiry-tracker.ts";
import { migrateSqliteSchema } from "./sqlite-schema.ts";
import { openSqliteDriver } from "./sqlite-driver.ts";
import {
  assertRateLimitRecordOptions,
  assertRateLimitStoreKey,
  assertRateLimitWindowOptions,
  decisionFor,
  peekDecisionFor,
  RATE_LIMIT_CONSUME_SQL,
  RATE_LIMIT_EARLIEST_SQL,
  RATE_LIMIT_MIGRATIONS,
  RATE_LIMIT_RECORD_SQL,
  RATE_LIMIT_STATE_SQL,
  rateLimitConsumeParams,
  rateLimitRecordParams,
  rateLimitStateParams,
  type RateLimitDecision,
  type RateLimitRecordOptions,
  type RateLimitStore,
  type RateLimitWindowOptions,
} from "./rate-limit-store.ts";

export interface SqliteRateLimitStore extends RateLimitStore {
  close(): void;
}

export interface SqliteRateLimitStoreOptions {
  path: string;
}

export function createSqliteRateLimitStore(
  options: SqliteRateLimitStoreOptions,
): SqliteRateLimitStore {
  const driver = openSqliteDriver(options.path);
  migrateSqliteSchema(driver, "rate_limits", RATE_LIMIT_MIGRATIONS);
  const consumeStatement = driver.prepare(RATE_LIMIT_CONSUME_SQL),
    recordStatement = driver.prepare(RATE_LIMIT_RECORD_SQL),
    select = driver.prepare(RATE_LIMIT_STATE_SQL),
    remove = driver.prepare("DELETE FROM rate_limits WHERE key = ?"),
    sweep = driver.prepare("DELETE FROM rate_limits WHERE expires_at <= ?"),
    earliestExpiry = driver.prepare(RATE_LIMIT_EARLIEST_SQL);
  const tracker = new ExpiryTracker();
  tracker.reset(earliestExpiry.get()?.earliest);
  const runWrite = <T>(args: { expiresAt: number; now: number; work(): T }): T => {
    const { expiresAt, now } = args;
    const due = tracker.isDue(now);
    let nextEarliest: unknown = null;
    const outcome: T[] = [];
    driver.transact(() => {
      if (due) {
        sweep.run(now);
      }
      outcome.push(args.work());
      if (due) {
        nextEarliest = earliestExpiry.get()?.earliest;
      }
    });
    if (due) {
      tracker.reset(nextEarliest);
    } else {
      tracker.observe(expiresAt);
    }
    return outcome[0] as T;
  };
  return {
    close: (): void => {
      driver.close();
    },
    consume: async (
      key: string,
      windowOptions: RateLimitWindowOptions,
    ): Promise<RateLimitDecision> => {
      assertRateLimitStoreKey(key);
      assertRateLimitWindowOptions(windowOptions);
      const { inserted, state } = runWrite({
        expiresAt: windowOptions.now + windowOptions.windowMs,
        now: windowOptions.now,
        work: () => ({
          inserted: consumeStatement.get(...rateLimitConsumeParams(key, windowOptions)),
          state: select.get(...rateLimitStateParams(key, windowOptions.now)),
        }),
      });
      const row = state as { count: number; expires_at: number };
      return decisionFor({
        allowed: inserted !== undefined,
        count: row.count,
        expiresAt: row.expires_at,
        options: windowOptions,
      });
    },
    peek: async (
      key: string,
      windowOptions: RateLimitWindowOptions,
    ): Promise<RateLimitDecision> => {
      assertRateLimitStoreKey(key);
      assertRateLimitWindowOptions(windowOptions);
      const row = select.get(...rateLimitStateParams(key, windowOptions.now));
      const state = row as { count: number; expires_at: number | null };
      return peekDecisionFor(state.count, state.expires_at, windowOptions);
    },
    record: async (key: string, recordOptions: RateLimitRecordOptions): Promise<void> => {
      assertRateLimitStoreKey(key);
      assertRateLimitRecordOptions(recordOptions);
      runWrite({
        expiresAt: recordOptions.now + recordOptions.windowMs,
        now: recordOptions.now,
        work: () => {
          recordStatement.get(...rateLimitRecordParams(key, recordOptions));
        },
      });
    },
    reset: async (key: string): Promise<void> => {
      assertRateLimitStoreKey(key);
      remove.run(key);
    },
  };
}
