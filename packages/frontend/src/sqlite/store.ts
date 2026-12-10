import type { CachedPage, PageCacheStore } from "../routing/page-cache.ts";
import { openSqliteDriver } from "./driver.ts";
import { migrateSqliteSchema } from "./schema.ts";

export interface SqlitePageCacheStoreOptions {
  path: string;
}

export interface SqlitePageCacheStore extends PageCacheStore {
  close(): void;
}

const BUSY_TIMEOUT_MS = 5000;

export function createSqlitePageCacheStore(
  options: SqlitePageCacheStoreOptions,
): SqlitePageCacheStore {
  const driver = openSqliteDriver(options.path);
  driver.exec("PRAGMA journal_mode = WAL");
  driver.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  migrateSqliteSchema(driver, "page_cache", [
    [
      "CREATE TABLE IF NOT EXISTS page_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS page_cache_tags (tag TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (tag, key))",
      "CREATE INDEX IF NOT EXISTS page_cache_tags_key ON page_cache_tags (key)",
    ],
  ]);
  const select = driver.prepare("SELECT value, expires_at FROM page_cache WHERE key = ?"),
    upsert = driver.prepare(
      "INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at",
    ),
    removeEntry = driver.prepare("DELETE FROM page_cache WHERE key = ?"),
    removeTags = driver.prepare("DELETE FROM page_cache_tags WHERE key = ?"),
    insertTag = driver.prepare("INSERT OR IGNORE INTO page_cache_tags (tag, key) VALUES (?, ?)"),
    sweepEntries = driver.prepare("DELETE FROM page_cache WHERE expires_at <= ?"),
    sweepTags = driver.prepare(
      "DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)",
    );
  const remove = (key: string): void => {
    removeEntry.run(key);
    removeTags.run(key);
  };
  return {
    close: (): void => {
      driver.close();
    },
    get: async (key: string): Promise<CachedPage | undefined> => {
      const row = select.get(key);
      if (row === undefined) {
        return undefined;
      }
      const expiresAt = row.expires_at;
      if (typeof expiresAt !== "number" || expiresAt <= Date.now()) {
        remove(key);
        return undefined;
      }
      const { value } = row;
      if (typeof value !== "string") {
        remove(key);
        return undefined;
      }
      try {
        return JSON.parse(value) as CachedPage;
      } catch {
        remove(key);
        return undefined;
      }
    },
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      for (const tag of tags) {
        driver
          .prepare(
            "DELETE FROM page_cache WHERE key IN (SELECT key FROM page_cache_tags WHERE tag = ?)",
          )
          .run(tag);
      }
      sweepTags.run();
    },
    set: async (
      key: string,
      value: CachedPage,
      setOptions: { ttlMs: number; tags: readonly string[] },
    ): Promise<void> => {
      const now = Date.now();
      driver.exec("BEGIN IMMEDIATE");
      try {
        sweepEntries.run(now);
        sweepTags.run();
        upsert.run(key, JSON.stringify(value), now + setOptions.ttlMs);
        removeTags.run(key);
        for (const tag of setOptions.tags) {
          insertTag.run(tag, key);
        }
        driver.exec("COMMIT");
      } catch (error) {
        driver.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
