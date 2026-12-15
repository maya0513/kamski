import { ExpiryTracker } from "@kamski-js/core/internal";
import { migrateSqliteSchema, openSqliteDriver } from "@kamski-js/core/sqlite";
import {
  decodeSessionRow,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
} from "../session-store.ts";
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
} from "../rate-limit.ts";

export interface SqliteSessionStoreOptions {
  path: string;
}

export interface SqliteSessionStore<T> extends SessionStore<T> {
  close(): void;
}

export function createSqliteSessionStore<T>(
  options: SqliteSessionStoreOptions,
): SqliteSessionStore<T> {
  const driver = openSqliteDriver(options.path);
  migrateSqliteSchema(driver, "sessions", [
    [
      "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER)",
    ],
    ["CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions (expires_at)"],
  ]);
  const select = driver.prepare("SELECT data, expires_at FROM sessions WHERE id = ?"),
    upsert = driver.prepare(
      "INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at",
    ),
    remove = driver.prepare("DELETE FROM sessions WHERE id = ?"),
    updatePresent = driver.prepare(
      "UPDATE sessions SET data = ?, expires_at = ? WHERE id = ? AND (expires_at IS NULL OR expires_at > ?)",
    ),
    removeExpired = driver.prepare(
      "DELETE FROM sessions WHERE id = ? AND expires_at IS NOT NULL AND expires_at <= ?",
    ),
    sweep = driver.prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at <= ?"),
    earliestExpiry = driver.prepare(
      "SELECT expires_at AS earliest FROM sessions WHERE expires_at IS NOT NULL ORDER BY expires_at LIMIT 1",
    );
  const tracker = new ExpiryTracker();
  tracker.reset(earliestExpiry.get()?.earliest);
  return {
    close: (): void => {
      driver.close();
    },
    delete: async (id: string): Promise<void> => {
      remove.run(id);
    },
    get: async (id: string): Promise<SessionStoreEntry<T> | undefined> => {
      const row = select.get(id);
      if (row === undefined) {
        return undefined;
      }
      const entry = decodeSessionRow<T>(row.data, row.expires_at);
      if (entry === undefined) {
        remove.run(id);
      }
      return entry;
    },
    set: async (id: string, data: T, setOptions?: SessionStoreSetOptions): Promise<void> => {
      const now = Date.now(),
        expiresAt =
          setOptions?.ttlSeconds === undefined ? undefined : now + setOptions.ttlSeconds * 1000,
        due = tracker.isDue(now);
      let nextEarliest: unknown = null;
      driver.transact(() => {
        if (due) {
          sweep.run(now);
        }
        upsert.run(id, JSON.stringify(data), expiresAt ?? null);
        if (due) {
          nextEarliest = earliestExpiry.get()?.earliest;
        }
      });
      if (due) {
        tracker.reset(nextEarliest);
      } else {
        tracker.observe(expiresAt);
      }
    },
    updateIfPresent: async (
      id: string,
      data: T,
      setOptions?: SessionStoreSetOptions,
    ): Promise<boolean> => {
      const now = Date.now(),
        expiresAt =
          setOptions?.ttlSeconds === undefined ? undefined : now + setOptions.ttlSeconds * 1000;
      let changed = 0;
      driver.transact(() => {
        changed = updatePresent.run(JSON.stringify(data), expiresAt ?? null, id, now);
        removeExpired.run(id, now);
      });
      if (changed === 0) {
        return false;
      }
      tracker.observe(expiresAt);
      return true;
    },
  };
}

export interface SqliteRateLimitStore extends RateLimitStore {
  close(): void;
}

export function createSqliteRateLimitStore(
  options: SqliteSessionStoreOptions,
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
