import type { D1DatabaseLike } from "@kamski-js/core";
import { createD1SchemaGate } from "./d1-migration.ts";
import type { RateLimitDecision, RateLimitStore } from "./rate-limit-store.ts";
import { RATE_LIMIT_MIGRATIONS } from "./rate-limit-store-sqlite.ts";
import {
  assertRateLimitKey,
  assertRateLimitOptions,
  assertRateLimitRecordOptions,
  peekRateLimitWindow,
  rateLimitDecisionFor,
} from "./rate-limit-window.ts";

export function createD1RateLimitStore(db: D1DatabaseLike): RateLimitStore {
  const ensure = createD1SchemaGate(db, "rate_limits", { migrations: RATE_LIMIT_MIGRATIONS });
  return {
    consume: async (key, options): Promise<RateLimitDecision> => {
      assertRateLimitKey(key);
      assertRateLimitOptions(options);
      await ensure();
      const expiresAt = options.now + options.windowMs,
        results = await db.batch([
          db.prepare("DELETE FROM rate_limits WHERE expires_at <= ?").bind(options.now),
          db
            .prepare(
              "INSERT INTO rate_limits (key, expires_at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM rate_limits WHERE key = ? AND expires_at > ?) < ? RETURNING expires_at",
            )
            .bind(key, expiresAt, key, options.now, options.limit),
          db
            .prepare(
              "SELECT expires_at FROM rate_limits WHERE key = ? AND expires_at > ? ORDER BY expires_at",
            )
            .bind(key, options.now),
        ]),
        inserted = (results[1] as { results: unknown[] }).results.length > 0,
        expiries = (results[2] as { results: { expires_at: number }[] }).results.map(
          (row) => row.expires_at,
        );
      return rateLimitDecisionFor(expiries, options, inserted);
    },
    peek: async (key, options): Promise<RateLimitDecision> => {
      assertRateLimitKey(key);
      assertRateLimitOptions(options);
      await ensure();
      const results = await db.batch([
          db
            .prepare("DELETE FROM rate_limits WHERE key = ? AND expires_at <= ?")
            .bind(key, options.now),
          db
            .prepare("SELECT expires_at FROM rate_limits WHERE key = ? ORDER BY expires_at")
            .bind(key),
        ]),
        expiries = (results[1] as { results: { expires_at: number }[] }).results.map(
          (row) => row.expires_at,
        );
      return peekRateLimitWindow(expiries, options).decision;
    },
    record: async (key, options): Promise<void> => {
      assertRateLimitKey(key);
      assertRateLimitRecordOptions(options);
      await ensure();
      await db.batch([
        db.prepare("DELETE FROM rate_limits WHERE expires_at <= ?").bind(options.now),
        db
          .prepare("INSERT INTO rate_limits (key, expires_at) VALUES (?, ?)")
          .bind(key, options.now + options.windowMs),
      ]);
    },
    reset: async (key): Promise<void> => {
      assertRateLimitKey(key);
      await ensure();
      await db.prepare("DELETE FROM rate_limits WHERE key = ?").bind(key).run();
    },
    scope: "shared",
  };
}
