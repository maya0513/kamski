import type { D1DatabaseLike } from "@kamski-js/backend";
import type { CachedPage, PageCacheStore } from "./page-cache.ts";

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

export function createD1PageCacheStore(db: D1DatabaseLike): PageCacheStore {
  let ready: Promise<void> | null = null;
  const ensureSchema = async (): Promise<void> => {
    ready ??= migrateD1Schema(db, "page_cache", [
      [
        "CREATE TABLE IF NOT EXISTS page_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL)",
        "CREATE TABLE IF NOT EXISTS page_cache_tags (tag TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (tag, key))",
        "CREATE INDEX IF NOT EXISTS page_cache_tags_key ON page_cache_tags (key)",
      ],
    ]).catch((error: unknown) => {
      ready = null;
      throw error;
    });
    await ready;
  };
  const remove = async (key: string): Promise<void> => {
    await db.batch([
      db.prepare("DELETE FROM page_cache WHERE key = ?").bind(key),
      db.prepare("DELETE FROM page_cache_tags WHERE key = ?").bind(key),
    ]);
  };
  return {
    get: async (key: string): Promise<CachedPage | undefined> => {
      await ensureSchema();
      const row = await db
        .prepare("SELECT value, expires_at FROM page_cache WHERE key = ?")
        .bind(key)
        .first<{ value: unknown; expires_at: unknown }>();
      if (row === null) {
        return undefined;
      }
      const expiresAt = row.expires_at;
      if (typeof expiresAt !== "number" || expiresAt <= Date.now()) {
        await remove(key);
        return undefined;
      }
      const { value } = row;
      if (typeof value !== "string") {
        await remove(key);
        return undefined;
      }
      try {
        return JSON.parse(value) as CachedPage;
      } catch {
        await remove(key);
        return undefined;
      }
    },
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      await ensureSchema();
      await db.batch([
        ...tags.map((tag) =>
          db
            .prepare(
              "DELETE FROM page_cache WHERE key IN (SELECT key FROM page_cache_tags WHERE tag = ?)",
            )
            .bind(tag),
        ),
        db.prepare("DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)"),
      ]);
    },
    set: async (
      key: string,
      value: CachedPage,
      setOptions: { ttlMs: number; tags: readonly string[] },
    ): Promise<void> => {
      await ensureSchema();
      const now = Date.now();
      await db.batch([
        db.prepare("DELETE FROM page_cache WHERE expires_at <= ?").bind(now),
        db.prepare("DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)"),
        db
          .prepare(
            "INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at",
          )
          .bind(key, JSON.stringify(value), now + setOptions.ttlMs),
        db.prepare("DELETE FROM page_cache_tags WHERE key = ?").bind(key),
        ...setOptions.tags.map((tag) =>
          db
            .prepare("INSERT OR IGNORE INTO page_cache_tags (tag, key) VALUES (?, ?)")
            .bind(tag, key),
        ),
      ]);
    },
  };
}
