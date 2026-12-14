import { earliestFromD1Batch, ExpiryTracker, migrateD1Schema } from "@kamski-js/core/internal";

import type { D1DatabaseLike } from "@kamski-js/core";
import {
  decodeSessionRow,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
} from "./session-store.ts";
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
  rateLimitConsumeParams,
  rateLimitRecordParams,
  type RateLimitDecision,
  type RateLimitRecordOptions,
  type RateLimitStore,
  type RateLimitWindowOptions,
} from "./rate-limit.ts";

export type {
  D1AllResult,
  D1BatchResult,
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1Value,
} from "@kamski-js/core";

const EARLIEST_EXPIRY_SQL =
  "SELECT expires_at AS earliest FROM sessions WHERE expires_at IS NOT NULL ORDER BY expires_at LIMIT 1";

export function createD1SessionStore<T>(db: D1DatabaseLike): SessionStore<T> {
  let ready: Promise<void> | null = null;
  const tracker = new ExpiryTracker();
  const ensureSchema = async (): Promise<void> => {
    ready ??= (async (): Promise<void> => {
      await migrateD1Schema(db, "sessions", [
        [
          "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER)",
        ],
        ["CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions (expires_at)"],
      ]);
      const row = await db.prepare(EARLIEST_EXPIRY_SQL).first<{ earliest: unknown }>();
      tracker.reset(row?.earliest);
    })().catch((error: unknown) => {
      ready = null;
      throw error;
    });
    await ready;
  };
  const remove = async (id: string): Promise<void> => {
    await db.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
  };
  return {
    delete: async (id: string): Promise<void> => {
      await ensureSchema();
      await remove(id);
    },
    get: async (id: string): Promise<SessionStoreEntry<T> | undefined> => {
      await ensureSchema();
      const row = await db
        .prepare("SELECT data, expires_at FROM sessions WHERE id = ?")
        .bind(id)
        .first<{ data: unknown; expires_at: unknown }>();
      if (row === null) {
        return undefined;
      }
      const entry = decodeSessionRow<T>(row.data, row.expires_at);
      if (entry === undefined) {
        await remove(id);
      }
      return entry;
    },
    set: async (id: string, data: T, setOptions?: SessionStoreSetOptions): Promise<void> => {
      await ensureSchema();
      const now = Date.now(),
        expiresAt =
          setOptions?.ttlSeconds === undefined ? undefined : now + setOptions.ttlSeconds * 1000,
        upsert = db
          .prepare(
            "INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at",
          )
          .bind(id, JSON.stringify(data), expiresAt ?? null);
      if (tracker.isDue(now)) {
        const results = await db.batch([
          db
            .prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at <= ?")
            .bind(now),
          upsert,
          db.prepare(EARLIEST_EXPIRY_SQL),
        ]);
        tracker.reset(earliestFromD1Batch(results));
      } else {
        await db.batch([upsert]);
        tracker.observe(expiresAt);
      }
    },
    updateIfPresent: async (
      id: string,
      data: T,
      setOptions?: SessionStoreSetOptions,
    ): Promise<boolean> => {
      await ensureSchema();
      const now = Date.now(),
        expiresAt =
          setOptions?.ttlSeconds === undefined ? undefined : now + setOptions.ttlSeconds * 1000,
        results = await db.batch([
          db
            .prepare(
              "UPDATE sessions SET data = ?, expires_at = ? WHERE id = ? AND (expires_at IS NULL OR expires_at > ?) RETURNING id",
            )
            .bind(JSON.stringify(data), expiresAt ?? null, id, now),
          db
            .prepare(
              "DELETE FROM sessions WHERE id = ? AND expires_at IS NOT NULL AND expires_at <= ?",
            )
            .bind(id, now),
        ]);
      if (results[0] === undefined || results[0].results.length === 0) {
        return false;
      }
      tracker.observe(expiresAt);
      return true;
    },
  };
}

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
  const writeWindow = async (args: {
    expiresAt: number;
    now: number;
    params: (string | number)[];
    sql: string;
  }): Promise<{ count: number; expires_at: number }> => {
    const { expiresAt, now, params, sql } = args;
    await ensureSchema();
    const statement = db.prepare(sql).bind(...params);
    if (tracker.isDue(now)) {
      const results = await db.batch([
        db.prepare("DELETE FROM rate_limits WHERE expires_at <= ?").bind(now),
        statement,
        db.prepare(RATE_LIMIT_EARLIEST_SQL),
      ]);
      tracker.reset(earliestFromD1Batch(results));
      return results[1]?.results[0] as { count: number; expires_at: number };
    }
    const results = await db.batch([statement]);
    tracker.observe(expiresAt);
    return results[0]?.results[0] as { count: number; expires_at: number };
  };
  return {
    consume: async (key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision> => {
      assertRateLimitStoreKey(key);
      assertRateLimitWindowOptions(options);
      const row = await writeWindow({
        expiresAt: options.now + options.windowMs,
        now: options.now,
        params: rateLimitConsumeParams(key, options),
        sql: RATE_LIMIT_CONSUME_SQL,
      });
      return decisionFor(row.count, row.expires_at, options);
    },
    peek: async (key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision> => {
      assertRateLimitStoreKey(key);
      assertRateLimitWindowOptions(options);
      await ensureSchema();
      const row = await db
        .prepare("SELECT count, expires_at FROM rate_limits WHERE key = ?")
        .bind(key)
        .first<{ count: number; expires_at: number }>();
      return peekDecisionFor(
        row === null ? undefined : { count: row.count, expiresAt: row.expires_at },
        options,
      );
    },
    record: async (key: string, options: RateLimitRecordOptions): Promise<void> => {
      assertRateLimitStoreKey(key);
      assertRateLimitRecordOptions(options);
      await writeWindow({
        expiresAt: options.now + options.windowMs,
        now: options.now,
        params: rateLimitRecordParams(key, options),
        sql: RATE_LIMIT_RECORD_SQL,
      });
    },
    reset: async (key: string): Promise<void> => {
      assertRateLimitStoreKey(key);
      await ensureSchema();
      await db.prepare("DELETE FROM rate_limits WHERE key = ?").bind(key).run();
    },
  };
}
