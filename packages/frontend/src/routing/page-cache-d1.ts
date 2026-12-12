import type { D1DatabaseLike } from "@kamski-js/backend";
import {
  checkSchemaVersion,
  SCHEMA_VERSION_SELECT_SQL,
  SCHEMA_VERSION_UPSERT_SQL,
  SCHEMA_VERSIONS_CREATE_SQL,
} from "../schema-version.ts";
import { earliestFromD1Batch, ExpiryTracker } from "./expiry-tracker.ts";
import { decodeCachedPageRow, type CachedPage, type PageCacheStore } from "./page-cache.ts";

const EARLIEST_EXPIRY_SQL =
  "SELECT expires_at AS earliest FROM page_cache ORDER BY expires_at LIMIT 1";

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

export function createD1PageCacheStore(db: D1DatabaseLike): PageCacheStore {
  let ready: Promise<void> | null = null;
  const tracker = new ExpiryTracker();
  const ensureSchema = async (): Promise<void> => {
    ready ??= (async (): Promise<void> => {
      await migrateD1Schema(db, "page_cache", [
        [
          "CREATE TABLE IF NOT EXISTS page_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL)",
          "CREATE TABLE IF NOT EXISTS page_cache_tags (tag TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (tag, key))",
          "CREATE INDEX IF NOT EXISTS page_cache_tags_key ON page_cache_tags (key)",
        ],
        ["CREATE INDEX IF NOT EXISTS page_cache_expires_at ON page_cache (expires_at)"],
      ]);
      await db
        .prepare("DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)")
        .run();
      const row = await db.prepare(EARLIEST_EXPIRY_SQL).first<{ earliest: unknown }>();
      tracker.reset(row?.earliest);
    })().catch((error: unknown) => {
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
      const page = decodeCachedPageRow(row.value, row.expires_at);
      if (page === undefined) {
        await remove(key);
      }
      return page;
    },
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      await ensureSchema();
      await db.batch(
        tags.flatMap((tag) => [
          db
            .prepare(
              "DELETE FROM page_cache WHERE key IN (SELECT key FROM page_cache_tags WHERE tag = ?)",
            )
            .bind(tag),
          db
            .prepare(
              "DELETE FROM page_cache_tags WHERE key IN (SELECT key FROM page_cache_tags WHERE tag = ?)",
            )
            .bind(tag),
        ]),
      );
    },
    set: async (
      key: string,
      value: CachedPage,
      setOptions: { ttlMs: number; tags: readonly string[] },
    ): Promise<void> => {
      await ensureSchema();
      const now = Date.now(),
        due = tracker.isDue(now),
        results = await db.batch([
          ...(due
            ? [
                db
                  .prepare(
                    "DELETE FROM page_cache_tags WHERE key IN (SELECT key FROM page_cache WHERE expires_at <= ?)",
                  )
                  .bind(now),
                db.prepare("DELETE FROM page_cache WHERE expires_at <= ?").bind(now),
              ]
            : []),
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
          ...(due ? [db.prepare(EARLIEST_EXPIRY_SQL)] : []),
        ]);
      if (due) {
        tracker.reset(earliestFromD1Batch(results));
      } else {
        tracker.observe(now + setOptions.ttlMs);
      }
    },
  };
}
