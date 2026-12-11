import type { SessionStore, SessionStoreEntry, SessionStoreSetOptions } from "./session-store.ts";

export type D1Value = string | number | null | ArrayBuffer;

export interface D1PreparedStatementLike {
  bind(...values: D1Value[]): D1PreparedStatementLike;
  first<T>(): Promise<T | null>;
  run(): Promise<unknown>;
}

export interface D1DatabaseLike {
  prepare(sql: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
}

async function migrateD1Schema(
  db: D1DatabaseLike,
  name: string,
  migrations: readonly (readonly string[])[],
): Promise<void> {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)",
    )
    .run();
  const row = await db
      .prepare("SELECT version FROM kamski_schema_versions WHERE name = ?")
      .bind(name)
      .first<{ version: unknown }>(),
    current = row === null ? 0 : row.version;
  if (typeof current !== "number" || !Number.isInteger(current) || current < 0) {
    throw new Error(`kamski d1 schema "${name}" has an unreadable version: ${String(current)}`);
  }
  if (current > migrations.length) {
    throw new Error(
      `kamski d1 schema "${name}" is at version ${current}, newer than the supported version ${migrations.length}`,
    );
  }
  await db.batch([
    ...migrations.slice(current).flatMap((migration) => migration.map((sql) => db.prepare(sql))),
    db
      .prepare(
        "INSERT INTO kamski_schema_versions (name, version) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET version = excluded.version",
      )
      .bind(name, migrations.length),
  ]);
}

export function createD1SessionStore<T>(db: D1DatabaseLike): SessionStore<T> {
  let ready: Promise<void> | null = null;
  const ensureSchema = async (): Promise<void> => {
    ready ??= migrateD1Schema(db, "sessions", [
      [
        "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER)",
      ],
    ]).catch((error: unknown) => {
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
      const expiresAt = row.expires_at;
      if (typeof expiresAt === "number" && expiresAt <= Date.now()) {
        await remove(id);
        return undefined;
      }
      const { data } = row;
      if (typeof data !== "string") {
        await remove(id);
        return undefined;
      }
      try {
        return {
          data: JSON.parse(data) as T,
          expiresAt: typeof expiresAt === "number" ? expiresAt : undefined,
        };
      } catch {
        await remove(id);
        return undefined;
      }
    },
    set: async (id: string, data: T, setOptions?: SessionStoreSetOptions): Promise<void> => {
      await ensureSchema();
      const now = Date.now();
      await db.batch([
        db
          .prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at <= ?")
          .bind(now),
        db
          .prepare(
            "INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at",
          )
          .bind(
            id,
            JSON.stringify(data),
            setOptions?.ttlSeconds === undefined ? null : now + setOptions.ttlSeconds * 1000,
          ),
      ]);
    },
  };
}
