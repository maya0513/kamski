import { createExpiryTracker } from "./expiry-tracker.ts";
import { sessionEntryAfterSet, type SessionEntry } from "./session-entry.ts";
import type { SessionStore } from "./session-store.ts";
import type { SqliteDriver } from "./sqlite-driver.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";
import { createStoreValueCodec, type StoreEncryptionDeclaration } from "./store-encryption.ts";

export const SESSION_MIGRATIONS: readonly (readonly string[])[] = [
  [
    "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER)",
  ],
  ["CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions (expires_at)"],
];

export type SqliteSessionStore<T> = SessionStore<T> & { close(): void };

export function createSqliteSessionStore<T>(options: {
  encryption?: StoreEncryptionDeclaration;
  path: string;
}): SqliteSessionStore<T> {
  const codec = createStoreValueCodec(options.encryption, "session"),
    driver: SqliteDriver = openMigratedSqliteDriver(options.path, "sessions", SESSION_MIGRATIONS),
    tracker = createExpiryTracker();
  tracker.reset(driver.prepare("SELECT MIN(expires_at) AS earliest FROM sessions").get()?.earliest);
  const decode = async (
    id: string,
    row: Record<string, unknown>,
  ): Promise<SessionEntry<T> | undefined> => {
    const expiresAt =
      typeof row.expires_at === "number" && Number.isFinite(row.expires_at)
        ? row.expires_at
        : undefined;
    if (expiresAt !== undefined && expiresAt <= Date.now()) {
      return undefined;
    }
    if (typeof row.data !== "string") {
      return undefined;
    }
    const decoded = await codec.decode(row.data, id);
    if (decoded === undefined) {
      return undefined;
    }
    try {
      return { data: JSON.parse(decoded) as T, expiresAt };
    } catch {
      return undefined;
    }
  };
  const remove = (id: string): void => {
    driver.prepare("DELETE FROM sessions WHERE id = ?").run(id);
  };
  return {
    close: (): void => {
      driver.close();
    },
    delete: async (id): Promise<void> => {
      remove(id);
    },
    get: async (id): Promise<SessionEntry<T> | undefined> => {
      const row = driver.prepare("SELECT data, expires_at FROM sessions WHERE id = ?").get(id);
      if (row === undefined) {
        return undefined;
      }
      const entry = await decode(id, row);
      if (entry === undefined) {
        remove(id);
      }
      return entry;
    },
    scope: driver.scope,
    set: async (id, data, setOptions): Promise<void> => {
      const now = Date.now(),
        entry = sessionEntryAfterSet(data, now, setOptions),
        stored = await codec.encode(JSON.stringify(data), id);
      driver.transact(() => {
        if (tracker.isDue(now)) {
          driver
            .prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at <= ?")
            .run(now);
        }
        driver
          .prepare(
            "INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at",
          )
          .run(id, stored, entry.expiresAt ?? null);
        if (tracker.isDue(now)) {
          tracker.reset(
            driver.prepare("SELECT MIN(expires_at) AS earliest FROM sessions").get()?.earliest,
          );
        }
      });
      tracker.observe(entry.expiresAt);
    },
    updateIfPresent: async (id, data, setOptions): Promise<boolean> => {
      const now = Date.now(),
        entry = sessionEntryAfterSet(data, now, setOptions),
        stored = await codec.encode(JSON.stringify(data), id),
        rows = driver
          .prepare(
            "UPDATE sessions SET data = ?, expires_at = ? WHERE id = ? AND (expires_at IS NULL OR expires_at > ?) RETURNING id",
          )
          .all(stored, entry.expiresAt ?? null, id, now);
      if (rows.length > 0) {
        tracker.observe(entry.expiresAt);
      } else {
        driver
          .prepare(
            "DELETE FROM sessions WHERE id = ? AND expires_at IS NOT NULL AND expires_at <= ?",
          )
          .run(id, now);
      }
      return rows.length > 0;
    },
  };
}
