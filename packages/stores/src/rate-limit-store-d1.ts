import type { D1DatabaseLike } from "@kamski-js/core";
import { earliestFromD1Batch, ExpiryTracker } from "./expiry-tracker.ts";
import { migrateD1Schema } from "./d1-migration.ts";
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

export function createD1RateLimitStore(db: D1DatabaseLike): RateLimitStore {
  let ready: Promise<void> | null = null;
  const tracker = new ExpiryTracker();
  const ensureSchema = async (): Promise<void> => {
    ready ??= (async (): Promise<void> => {
      await migrateD1Schema(db, "rate_limits", RATE_LIMIT_MIGRATIONS);
      const row = await db.prepare(RATE_LIMIT_EARLIEST_SQL).first<{ earliest: unknown }>();
      tracker.reset(row?.earliest);
    })().catch((error: unknown) => {
      ready = null;
      throw error;
    });
    await ready;
  };
  const runWrite = async (args: {
    expiresAt: number;
    now: number;
    statements: ReturnType<D1DatabaseLike["prepare"]>[];
  }): Promise<Record<string, unknown>[][]> => {
    const { expiresAt, now, statements } = args;
    await ensureSchema();
    if (tracker.isDue(now)) {
      const results = await db.batch([
        db.prepare("DELETE FROM rate_limits WHERE expires_at <= ?").bind(now),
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
      await db.prepare("DELETE FROM rate_limits WHERE key = ?").bind(key).run();
    },
  };
}
