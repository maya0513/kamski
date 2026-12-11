import {
  decodeSessionRow,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
} from "../session-store.ts";
import { openSqliteDriver } from "./driver.ts";
import { migrateSqliteSchema } from "./schema.ts";

export interface SqliteSessionStoreOptions {
  path: string;
}

export interface SqliteSessionStore<T> extends SessionStore<T> {
  close(): void;
}

const BUSY_TIMEOUT_MS = 5000;

export function createSqliteSessionStore<T>(
  options: SqliteSessionStoreOptions,
): SqliteSessionStore<T> {
  const driver = openSqliteDriver(options.path);
  driver.exec("PRAGMA journal_mode = WAL");
  driver.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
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
    sweep = driver.prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at <= ?");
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
      const now = Date.now();
      sweep.run(now);
      upsert.run(
        id,
        JSON.stringify(data),
        setOptions?.ttlSeconds === undefined ? null : now + setOptions.ttlSeconds * 1000,
      );
    },
  };
}
