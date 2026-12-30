import { createExpiryTracker } from "./expiry-tracker.ts";
import {
  assertPageCacheSetOptions,
  decodeStoredPage,
  type CachedPage,
  type PageCacheStore,
} from "./page-cache-store.ts";
import type { SqliteDriver } from "./sqlite-driver.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";
import { createStoreValueCodec, type StoreEncryptionDeclaration } from "./store-encryption.ts";
import {
  MAX_TAG_GENERATIONS,
  TAG_GENERATION_EPOCH_SCALE,
  tagGenerationEpochOf,
} from "./tag-generations.ts";

export const PAGE_CACHE_MIGRATIONS: readonly (readonly string[])[] = [
  [
    "CREATE TABLE IF NOT EXISTS page_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS page_cache_tags (tag TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (tag, key))",
  ],
  ["CREATE INDEX IF NOT EXISTS page_cache_tags_key ON page_cache_tags (key)"],
  ["CREATE INDEX IF NOT EXISTS page_cache_expires_at ON page_cache (expires_at)"],
  [
    "CREATE TABLE IF NOT EXISTS page_cache_tag_generations (tag TEXT PRIMARY KEY, generation INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS page_cache_tag_generation_epoch (id INTEGER PRIMARY KEY, epoch INTEGER NOT NULL)",
  ],
];

export type SqlitePageCacheStore = PageCacheStore & { close(): void };

export function storedGeneration(value: unknown, epoch: number): number {
  const base = epoch * TAG_GENERATION_EPOCH_SCALE;
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= base &&
    value < base + TAG_GENERATION_EPOCH_SCALE
    ? value
    : base;
}

export function createSqlitePageCacheStore(options: {
  encryption?: StoreEncryptionDeclaration;
  path: string;
}): SqlitePageCacheStore {
  const codec = createStoreValueCodec(options.encryption, "page-cache"),
    driver: SqliteDriver = openMigratedSqliteDriver(
      options.path,
      "page_cache",
      PAGE_CACHE_MIGRATIONS,
    ),
    tracker = createExpiryTracker();
  driver.prepare("DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)").run();
  tracker.reset(
    driver.prepare("SELECT MIN(expires_at) AS earliest FROM page_cache").get()?.earliest,
  );
  const epochOf = (): number =>
      tagGenerationEpochOf(
        driver.prepare("SELECT epoch FROM page_cache_tag_generation_epoch WHERE id = 1").get()
          ?.epoch,
      ),
    generationOf = (tag: string, epoch: number): number =>
      storedGeneration(
        driver.prepare("SELECT generation FROM page_cache_tag_generations WHERE tag = ?").get(tag)
          ?.generation,
        epoch,
      ),
    generationsOf = (tags: readonly string[]): number[] => {
      const epoch = epochOf();
      return tags.map((tag) => generationOf(tag, epoch));
    },
    bumpAll = (tags: readonly string[]): void => {
      let epoch = epochOf(),
        base = epoch * TAG_GENERATION_EPOCH_SCALE,
        trackedCount = driver
          .prepare(
            "SELECT COUNT(*) AS count FROM page_cache_tag_generations WHERE generation > ? AND generation < ?",
          )
          .get(base, base + TAG_GENERATION_EPOCH_SCALE)?.count as number;
      const upsert = driver.prepare(
        "INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, ?) ON CONFLICT(tag) DO UPDATE SET generation = excluded.generation",
      );
      for (const tag of tags) {
        const current = generationOf(tag, epoch);
        if (
          current - base + 1 >= TAG_GENERATION_EPOCH_SCALE ||
          (current === base && trackedCount >= MAX_TAG_GENERATIONS)
        ) {
          epoch += 1;
          base = epoch * TAG_GENERATION_EPOCH_SCALE;
          trackedCount = 1;
          driver
            .prepare(
              "INSERT INTO page_cache_tag_generation_epoch (id, epoch) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET epoch = excluded.epoch",
            )
            .run(epoch);
          driver.prepare("DELETE FROM page_cache_tag_generations").run();
          driver
            .prepare("INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, ?)")
            .run(tag, base + 1);
        } else {
          upsert.run(tag, current + 1);
          if (current === base) {
            trackedCount += 1;
          }
        }
      }
    },
    removeEntry = (key: string): void => {
      driver.prepare("DELETE FROM page_cache WHERE key = ?").run(key);
      driver.prepare("DELETE FROM page_cache_tags WHERE key = ?").run(key);
    };
  return {
    close: (): void => {
      driver.close();
    },
    get: async (key): Promise<CachedPage | undefined> => {
      const row = driver.prepare("SELECT value, expires_at FROM page_cache WHERE key = ?").get(key);
      if (row === undefined) {
        return undefined;
      }
      const page = await decodeStoredPage(codec, row.value, key, row.expires_at);
      if (page === undefined) {
        driver.transact(() => {
          removeEntry(key);
        });
      }
      return page;
    },
    invalidateTags: async (tags): Promise<void> => {
      const unique = [...new Set(tags)];
      if (unique.length === 0) {
        return;
      }
      driver.transact(() => {
        const removeTagged = driver.prepare(
          "DELETE FROM page_cache WHERE key IN (SELECT key FROM page_cache_tags WHERE tag = ?)",
        );
        for (const tag of unique) {
          removeTagged.run(tag);
        }
        driver
          .prepare("DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)")
          .run();
        bumpAll(unique);
      });
    },
    scope: driver.scope,
    set: async (key, value, setOptions): Promise<void> => {
      assertPageCacheSetOptions(setOptions);
      const now = Date.now(),
        expiresAt = now + setOptions.ttlMs,
        stored = await codec.encode(JSON.stringify(value), key);
      driver.transact(() => {
        if (
          setOptions.tagGenerations !== undefined &&
          generationsOf(setOptions.tags).some(
            (generation, index) => generation !== setOptions.tagGenerations?.[index],
          )
        ) {
          return;
        }
        if (tracker.isDue(now)) {
          driver.prepare("DELETE FROM page_cache WHERE expires_at <= ?").run(now);
          driver
            .prepare("DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)")
            .run();
        }
        driver
          .prepare(
            "INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at",
          )
          .run(key, stored, expiresAt);
        driver.prepare("DELETE FROM page_cache_tags WHERE key = ?").run(key);
        for (const tag of new Set(setOptions.tags)) {
          driver.prepare("INSERT INTO page_cache_tags (tag, key) VALUES (?, ?)").run(tag, key);
        }
        if (tracker.isDue(now)) {
          tracker.reset(
            driver.prepare("SELECT MIN(expires_at) AS earliest FROM page_cache").get()?.earliest,
          );
        }
      });
      tracker.observe(expiresAt);
    },
    tagGenerations: async (tags) => generationsOf(tags),
  };
}
