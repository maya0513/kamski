import { ExpiryTracker } from "./expiry-tracker.ts";
import {
  assertTagGenerations,
  decodeCachedPageRow,
  MAX_TAG_GENERATIONS,
  PAGE_CACHE_EARLIEST_SQL,
  PAGE_CACHE_MIGRATIONS,
  tagGenerationValue,
  type CachedPage,
  type PageCacheSetOptions,
  type PageCacheStore,
} from "./page-cache-store.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";

export interface SqlitePageCacheStoreOptions {
  path: string;
}

export interface SqlitePageCacheStore extends PageCacheStore {
  close(): void;
}

export function createSqlitePageCacheStore(
  options: SqlitePageCacheStoreOptions,
): SqlitePageCacheStore {
  const driver = openMigratedSqliteDriver(options.path, "page_cache", PAGE_CACHE_MIGRATIONS);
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
    earliestExpiry = driver.prepare(PAGE_CACHE_EARLIEST_SQL),
    selectGeneration = driver.prepare(
      "SELECT generation FROM page_cache_tag_generations WHERE tag = ?",
    ),
    bumpGeneration = driver.prepare(
      "INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, 1) ON CONFLICT(tag) DO UPDATE SET generation = generation + 1",
    ),
    selectEpoch = driver.prepare("SELECT epoch FROM page_cache_tag_generation_epoch WHERE id = 1"),
    upsertEpoch = driver.prepare(
      "INSERT INTO page_cache_tag_generation_epoch (id, epoch) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET epoch = excluded.epoch",
    ),
    clearGenerations = driver.prepare("DELETE FROM page_cache_tag_generations"),
    countGenerations = driver.prepare("SELECT COUNT(*) AS count FROM page_cache_tag_generations");
  const epochOf = (): number => {
    const epoch = selectEpoch.get()?.epoch;
    return typeof epoch === "number" && Number.isInteger(epoch) && epoch >= 0 ? epoch : 0;
  };
  const generationOf = (epoch: number, tag: string): number => {
    const generation = selectGeneration.get(tag)?.generation;
    return tagGenerationValue(epoch, typeof generation === "number" ? generation : 0);
  };
  const tracker = new ExpiryTracker();
  tracker.reset(earliestExpiry.get()?.earliest);
  const remove = (key: string): void => {
    driver.transact(() => {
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
      driver.transact(() => {
        let epoch = epochOf(),
          tracked = Number(countGenerations.get()?.count);
        for (const tag of new Set(tags)) {
          if (selectGeneration.get(tag) === undefined) {
            if (tracked >= MAX_TAG_GENERATIONS) {
              epoch += 1;
              upsertEpoch.run(epoch);
              clearGenerations.run();
              tracked = 0;
            }
            tracked += 1;
          }
          bumpGeneration.run(tag);
        }
        for (const tag of tags) {
          removeEntriesWithTag.run(tag);
          removeTagsOfTaggedEntries.run(tag);
        }
      });
    },
    set: async (key: string, value: CachedPage, setOptions: PageCacheSetOptions): Promise<void> => {
      assertTagGenerations(setOptions.tags, setOptions.tagGenerations);
      const now = Date.now(),
        due = tracker.isDue(now),
        snapshot = setOptions.tagGenerations;
      let nextEarliest: unknown = null;
      driver.transact(() => {
        if (due) {
          sweepExpiredTags.run(now);
          sweepEntries.run(now);
        }
        if (
          snapshot === undefined ||
          setOptions.tags.every((tag, index) => generationOf(epochOf(), tag) === snapshot[index])
        ) {
          upsert.run(key, JSON.stringify(value), now + setOptions.ttlMs);
          removeTags.run(key);
          for (const tag of setOptions.tags) {
            insertTag.run(tag, key);
          }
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
    tagGenerations: async (tags: readonly string[]): Promise<number[]> => {
      const epoch = epochOf();
      return tags.map((tag) => generationOf(epoch, tag));
    },
  };
}
