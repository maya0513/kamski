import type { D1DatabaseLike } from "@kamski-js/core";
import { createExpiryTracker, earliestFromD1Batch } from "./expiry-tracker.ts";
import { createD1SchemaGate } from "./d1-migration.ts";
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
  RATE_LIMIT_DELETE_SQL,
  RATE_LIMIT_SWEEP_SQL,
} from "./rate-limit-store.ts";

export function createD1RateLimitStore(db: D1DatabaseLike): RateLimitStore {
  const tracker = createExpiryTracker();
  const ensureSchema = createD1SchemaGate({
    db,
    earliestSql: RATE_LIMIT_EARLIEST_SQL,
    migrations: RATE_LIMIT_MIGRATIONS,
    name: "rate_limits",
    tracker,
  });
  const runWrite = async (args: {
    expiresAt: number;
    now: number;
    statements: ReturnType<D1DatabaseLike["prepare"]>[];
  }): Promise<Record<string, unknown>[][]> => {
    const { expiresAt, now, statements } = args;
    await ensureSchema();
    if (tracker.isDue(now)) {
      const results = await db.batch([
        db.prepare(RATE_LIMIT_SWEEP_SQL).bind(now),
        ...statements,
        db.prepare(RATE_LIMIT_EARLIEST_SQL),
      ]);
      tracker.reset(earliestFromD1Batch(results));
      return results.slice(1, -1).map((result) => result.results);
    }
    const results = await db.batch(statements);
    tracker.observe(expiresAt);
    return results.map((result) => result.results);
  };
  return {
    scope: "shared",
    consume: async (key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision> => {
      assertRateLimitStoreKey(key);
      assertRateLimitWindowOptions(options);
      const [inserted, state] = await runWrite({
        expiresAt: options.now + options.windowMs,
        now: options.now,
        statements: [
          db.prepare(RATE_LIMIT_CONSUME_SQL).bind(...rateLimitConsumeParams(key, options)),
          db.prepare(RATE_LIMIT_STATE_SQL).bind(...rateLimitStateParams(key, options.now)),
        ],
      });
      const row = (state as { count: number; expires_at: number }[])[0] as {
        count: number;
        expires_at: number;
      };
      return decisionFor({
        allowed: (inserted as unknown[]).length > 0,
        count: row.count,
        expiresAt: row.expires_at,
        options,
      });
    },
    peek: async (key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision> => {
      assertRateLimitStoreKey(key);
      assertRateLimitWindowOptions(options);
      await ensureSchema();
      const row = await db
        .prepare(RATE_LIMIT_STATE_SQL)
        .bind(...rateLimitStateParams(key, options.now))
        .first<{ count: number; expires_at: number | null }>();
      const state = row as { count: number; expires_at: number | null };
      return peekDecisionFor(state.count, state.expires_at, options);
    },
    record: async (key: string, options: RateLimitRecordOptions): Promise<void> => {
      assertRateLimitStoreKey(key);
      assertRateLimitRecordOptions(options);
      await runWrite({
        expiresAt: options.now + options.windowMs,
        now: options.now,
        statements: [
          db.prepare(RATE_LIMIT_RECORD_SQL).bind(...rateLimitRecordParams(key, options)),
        ],
      });
    },
    reset: async (key: string): Promise<void> => {
      assertRateLimitStoreKey(key);
      await ensureSchema();
      await db.prepare(RATE_LIMIT_DELETE_SQL).bind(key).run();
    },
  };
}
