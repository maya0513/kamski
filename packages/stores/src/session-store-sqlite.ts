import { createExpiryTracker } from "./expiry-tracker.ts";
import { createStoreValueCodec, type StoreEncryption } from "./store-encryption.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";
import { sqliteStoreScope } from "./sqlite-scope.ts";
import {
  decodeSessionRow,
  sessionExpiresAt,
  SESSION_EARLIEST_SQL,
  SESSION_MIGRATIONS,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
  SESSION_SELECT_SQL,
  SESSION_UPSERT_SQL,
  SESSION_DELETE_SQL,
  SESSION_DELETE_EXPIRED_SQL,
  SESSION_SWEEP_SQL,
  SESSION_UPDATE_SQL,
} from "./session-store.ts";

export interface SqliteSessionStoreOptions {
  path: string;
  encryption?: StoreEncryption | undefined;
}

export interface SqliteSessionStore<T> extends SessionStore<T> {
  close(): void;
}

export function createSqliteSessionStore<T>(
  options: SqliteSessionStoreOptions,
): SqliteSessionStore<T> {
  const codec = createStoreValueCodec(options.encryption, "session");
  const driver = openMigratedSqliteDriver(options.path, "sessions", SESSION_MIGRATIONS);
  const select = driver.prepare(SESSION_SELECT_SQL),
    upsert = driver.prepare(SESSION_UPSERT_SQL),
    remove = driver.prepare(SESSION_DELETE_SQL),
    updatePresent = driver.prepare(SESSION_UPDATE_SQL),
    removeExpired = driver.prepare(SESSION_DELETE_EXPIRED_SQL),
    sweep = driver.prepare(SESSION_SWEEP_SQL),
    earliestExpiry = driver.prepare(SESSION_EARLIEST_SQL);
  const tracker = createExpiryTracker();
  tracker.reset(earliestExpiry.get()?.earliest);
  return {
    scope: sqliteStoreScope(options.path),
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
      const decoded = typeof row.data === "string" ? await codec.decode(row.data, id) : undefined;
      const entry = decodeSessionRow<T>(decoded, row.expires_at);
      if (entry === undefined) {
        remove.run(id);
      }
      return entry;
    },
    set: async (id: string, data: T, setOptions?: SessionStoreSetOptions): Promise<void> => {
      const now = Date.now(),
        expiresAt = sessionExpiresAt(now, setOptions),
        due = tracker.isDue(now);
      const encoded = await codec.encode(JSON.stringify(data), id);
      let nextEarliest: unknown = null;
      driver.transact(() => {
        if (due) {
          sweep.run(now);
        }
        upsert.run(id, encoded, expiresAt ?? null);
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
        expiresAt = sessionExpiresAt(now, setOptions);
      const encoded = await codec.encode(JSON.stringify(data), id);
      let changed = 0;
      driver.transact(() => {
        changed = updatePresent.run(encoded, expiresAt ?? null, id, now);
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
