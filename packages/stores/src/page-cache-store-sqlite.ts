import { createExpiryTracker } from "./expiry-tracker.ts";
import {
  assertTagGenerations,
  MAX_TAG_GENERATIONS,
  TAG_GENERATION_EPOCH_SCALE,
  tagGenerationCountOf,
  tagGenerationEpochOf,
  tagGenerationValue,
} from "./tag-generations.ts";
import {
  decodeCachedPageRow,
  PAGE_CACHE_EARLIEST_SQL,
  PAGE_CACHE_MIGRATIONS,
  type CachedPage,
  type PageCacheSetOptions,
  type PageCacheStore,
  PAGE_CACHE_SELECT_SQL,
  PAGE_CACHE_DELETE_SQL,
  PAGE_CACHE_TAGS_DELETE_SQL,
  PAGE_CACHE_SWEEP_SQL,
  PAGE_CACHE_TAGS_SWEEP_SQL,
  PAGE_CACHE_DELETE_TAGGED_SQL,
  PAGE_CACHE_TAGS_DELETE_TAGGED_SQL,
  PAGE_CACHE_TAGS_PRUNE_SQL,
  TAG_GENERATION_SELECT_SQL,
  TAG_GENERATION_BUMP_SQL,
  TAG_GENERATION_COUNT_SQL,
  TAG_GENERATION_CLEAR_SQL,
  TAG_GENERATION_EPOCH_SELECT_SQL,
  TAG_GENERATION_EPOCH_UPSERT_SQL,
} from "./page-cache-store.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";
import { createStoreValueCodec, type StoreEncryption } from "./store-encryption.ts";

export interface SqlitePageCacheStoreOptions {
  path: string;
  encryption?: StoreEncryption | undefined;
}

export interface SqlitePageCacheStore extends PageCacheStore {
  close(): void;
}

export function createSqlitePageCacheStore(
  options: SqlitePageCacheStoreOptions,
): SqlitePageCacheStore {
  const codec = createStoreValueCodec(options.encryption, "page-cache");
  const driver = openMigratedSqliteDriver(options.path, "page_cache", PAGE_CACHE_MIGRATIONS);
  driver.exec(PAGE_CACHE_TAGS_PRUNE_SQL);
  const select = driver.prepare(PAGE_CACHE_SELECT_SQL),
    upsert = driver.prepare(
      "INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at",
    ),
    removeEntry = driver.prepare(PAGE_CACHE_DELETE_SQL),
    removeTags = driver.prepare(PAGE_CACHE_TAGS_DELETE_SQL),
    insertTag = driver.prepare("INSERT OR IGNORE INTO page_cache_tags (tag, key) VALUES (?, ?)"),
    sweepEntries = driver.prepare(PAGE_CACHE_SWEEP_SQL),
    sweepExpiredTags = driver.prepare(PAGE_CACHE_TAGS_SWEEP_SQL),
    removeEntriesWithTag = driver.prepare(PAGE_CACHE_DELETE_TAGGED_SQL),
    removeTagsOfTaggedEntries = driver.prepare(PAGE_CACHE_TAGS_DELETE_TAGGED_SQL),
    earliestExpiry = driver.prepare(PAGE_CACHE_EARLIEST_SQL),
    selectGeneration = driver.prepare(TAG_GENERATION_SELECT_SQL),
    bumpGeneration = driver.prepare(TAG_GENERATION_BUMP_SQL),
    selectEpoch = driver.prepare(TAG_GENERATION_EPOCH_SELECT_SQL),
    upsertEpoch = driver.prepare(TAG_GENERATION_EPOCH_UPSERT_SQL),
    clearGenerations = driver.prepare(TAG_GENERATION_CLEAR_SQL),
    countGenerations = driver.prepare(TAG_GENERATION_COUNT_SQL);
  const epochOf = (): number => tagGenerationEpochOf(selectEpoch.get()?.epoch);
  const generationOf = (epoch: number, tag: string): number =>
    tagGenerationValue(epoch, tagGenerationCountOf(selectGeneration.get(tag)?.generation));
  const tracker = createExpiryTracker();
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
      const decoded =
        typeof row.value === "string" ? await codec.decode(row.value, key) : undefined;
      const page = decodeCachedPageRow(decoded, row.expires_at);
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
          const row = selectGeneration.get(tag);
          if (
            (row === undefined && tracked >= MAX_TAG_GENERATIONS) ||
            (row !== undefined &&
              tagGenerationCountOf(row.generation) + 1 >= TAG_GENERATION_EPOCH_SCALE)
          ) {
            epoch += 1;
            upsertEpoch.run(epoch);
            clearGenerations.run();
            tracked = 1;
          } else if (row === undefined) {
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
      const encoded = await codec.encode(JSON.stringify(value), key);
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
          upsert.run(key, encoded, now + setOptions.ttlMs);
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
