import {
  checkSchemaVersion,
  SCHEMA_VERSION_SELECT_SQL,
  SCHEMA_VERSION_UPSERT_SQL,
  SCHEMA_VERSIONS_CREATE_SQL,
} from "./schema-version.ts";
import {
  decodeSessionRow,
  earliestFromD1Batch,
  ExpiryTracker,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
} from "./session-store.ts";

export type D1Value = string | number | null | ArrayBuffer;

export interface D1PreparedStatementLike {
  bind(...values: D1Value[]): D1PreparedStatementLike;
  first<T>(): Promise<T | null>;
  run(): Promise<unknown>;
}

export interface D1BatchResult {
  results: Record<string, unknown>[];
}

export interface D1DatabaseLike {
  prepare(sql: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<D1BatchResult[]>;
}

const EARLIEST_EXPIRY_SQL =
  "SELECT expires_at AS earliest FROM sessions WHERE expires_at IS NOT NULL ORDER BY expires_at LIMIT 1";

async function migrateD1Schema(
  db: D1DatabaseLike,
  name: string,
  migrations: readonly (readonly string[])[],
): Promise<void> {
  await db.prepare(SCHEMA_VERSIONS_CREATE_SQL).run();
  const readCurrent = async (): Promise<number> => {
      const row = await db
        .prepare(SCHEMA_VERSION_SELECT_SQL)
        .bind(name)
        .first<{ version: unknown }>();
      return checkSchemaVersion({
        current: row === null ? 0 : row.version,
        kind: "d1",
        name,
        supported: migrations.length,
      });
    },
    current = await readCurrent();
  try {
    await db.batch([
      ...migrations.slice(current).flatMap((migration) => migration.map((sql) => db.prepare(sql))),
      db.prepare(SCHEMA_VERSION_UPSERT_SQL).bind(name, migrations.length),
    ]);
  } catch (error) {
    if ((await readCurrent()) < migrations.length) {
      throw error;
    }
  }
}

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
