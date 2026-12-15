import { ExpiryTracker } from "./expiry-tracker.ts";
import { migrateSqliteSchema } from "./sqlite-schema.ts";
import { openSqliteDriver } from "./sqlite-driver.ts";
import {
  decodeSessionRow,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
} from "./session-store.ts";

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
