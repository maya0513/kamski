import { ExpiryTracker } from "../routing/expiry-tracker.ts";
import {
  decodeCachedPageRow,
  type CachedPage,
  type PageCacheStore,
} from "../routing/page-cache.ts";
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
    ["CREATE INDEX IF NOT EXISTS page_cache_expires_at ON page_cache (expires_at)"],
  ]);
  driver.exec("DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)");
  const select = driver.prepare("SELECT value, expires_at FROM page_cache WHERE key = ?"),
    upsert = driver.prepare(
      "INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at",
    ),
    removeEntry = driver.prepare("DELETE FROM page_cache WHERE key = ?"),
    removeTags = driver.prepare("DELETE FROM page_cache_tags WHERE key = ?"),
    insertTag = driver.prepare("INSERT OR IGNORE INTO page_cache_tags (tag, key) VALUES (?, ?)"),
    sweepEntries = driver.prepare("DELETE FROM page_cache WHERE expires_at <= ?"),
    sweepExpiredTags = driver.prepare(
      "DELETE FROM page_cache_tags WHERE key IN (SELECT key FROM page_cache WHERE expires_at <= ?)",
    ),
    removeEntriesWithTag = driver.prepare(
      "DELETE FROM page_cache WHERE key IN (SELECT key FROM page_cache_tags WHERE tag = ?)",
    ),
    removeTagsOfTaggedEntries = driver.prepare(
      "DELETE FROM page_cache_tags WHERE key IN (SELECT key FROM page_cache_tags WHERE tag = ?)",
    ),
    earliestExpiry = driver.prepare(
      "SELECT expires_at AS earliest FROM page_cache ORDER BY expires_at LIMIT 1",
    );
  const tracker = new ExpiryTracker();
  tracker.reset(earliestExpiry.get()?.earliest);
  const transact = (work: () => void): void => {
    driver.exec("BEGIN IMMEDIATE");
    try {
      work();
      driver.exec("COMMIT");
    } catch (error) {
      driver.exec("ROLLBACK");
      throw error;
    }
  };
  const remove = (key: string): void => {
    transact(() => {
      removeEntry.run(key);
      removeTags.run(key);
    });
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
      const page = decodeCachedPageRow(row.value, row.expires_at);
      if (page === undefined) {
        remove(key);
      }
      return page;
    },
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      transact(() => {
        for (const tag of tags) {
          removeEntriesWithTag.run(tag);
          removeTagsOfTaggedEntries.run(tag);
        }
      });
    },
    set: async (
      key: string,
      value: CachedPage,
      setOptions: { ttlMs: number; tags: readonly string[] },
    ): Promise<void> => {
      const now = Date.now(),
        due = tracker.isDue(now);
      let nextEarliest: unknown = null;
      transact(() => {
        if (due) {
          sweepExpiredTags.run(now);
          sweepEntries.run(now);
        }
        upsert.run(key, JSON.stringify(value), now + setOptions.ttlMs);
        removeTags.run(key);
        for (const tag of setOptions.tags) {
          insertTag.run(tag, key);
        }
        if (due) {
          nextEarliest = earliestExpiry.get()?.earliest;
        }
      });
      if (due) {
        tracker.reset(nextEarliest);
      } else {
        tracker.observe(now + setOptions.ttlMs);
      }
    },
  };
}
