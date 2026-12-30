import type { D1DatabaseLike } from "@kamski-js/core";
import { createD1SchemaGate } from "./d1-migration.ts";
import { createExpiryTracker, earliestFromD1Batch } from "./expiry-tracker.ts";
import {
  assertPageCacheSetOptions,
  decodeStoredPage,
  type CachedPage,
  type PageCacheStore,
} from "./page-cache-store.ts";
import { PAGE_CACHE_MIGRATIONS, storedGeneration } from "./page-cache-store-sqlite.ts";
import { createStoreValueCodec, type StoreEncryptionDeclaration } from "./store-encryption.ts";
import {
  MAX_TAG_GENERATIONS,
  TAG_GENERATION_EPOCH_SCALE,
  tagGenerationEpochOf,
} from "./tag-generations.ts";

async function d1TagGenerationsOf(db: D1DatabaseLike, tags: readonly string[]): Promise<number[]> {
  const results = await db.batch([
      db.prepare("SELECT epoch FROM page_cache_tag_generation_epoch WHERE id = 1"),
      ...tags.map((tag) =>
        db.prepare("SELECT generation FROM page_cache_tag_generations WHERE tag = ?").bind(tag),
      ),
    ]),
    epoch = tagGenerationEpochOf(
      (results[0]?.results[0] as { epoch?: unknown } | undefined)?.epoch,
    );
  return tags.map((tag, index) =>
    storedGeneration(
      (results[index + 1]?.results[0] as { generation?: unknown } | undefined)?.generation,
      epoch,
    ),
  );
}

async function batchAll(
  db: D1DatabaseLike,
  statements: ReturnType<D1DatabaseLike["prepare"]>[],
): Promise<void> {
  for (let index = 0; index < statements.length; index += 100) {
    await db.batch(statements.slice(index, index + 100));
  }
}

async function bumpD1TagGenerations(db: D1DatabaseLike, tags: readonly string[]): Promise<void> {
  const results = await db.batch([
      db.prepare("SELECT epoch FROM page_cache_tag_generation_epoch WHERE id = 1"),
      ...tags.map((tag) =>
        db.prepare("SELECT generation FROM page_cache_tag_generations WHERE tag = ?").bind(tag),
      ),
    ]),
    stored = new Map<string, unknown>(
      tags.map((tag, index) => [
        tag,
        (results[index + 1]?.results[0] as { generation?: unknown } | undefined)?.generation,
      ]),
    );
  let epoch = tagGenerationEpochOf(
      (results[0]?.results[0] as { epoch?: unknown } | undefined)?.epoch,
    ),
    base = epoch * TAG_GENERATION_EPOCH_SCALE;
  const countRow = await db
    .prepare(
      "SELECT COUNT(*) AS count FROM page_cache_tag_generations WHERE generation > ? AND generation < ?",
    )
    .bind(base, base + TAG_GENERATION_EPOCH_SCALE)
    .first<{ count: number }>();
  let trackedCount = (countRow as { count: number }).count;
  const statements: ReturnType<D1DatabaseLike["prepare"]>[] = [];
  for (const tag of tags) {
    const current = storedGeneration(stored.get(tag), epoch);
    if (
      current - base + 1 >= TAG_GENERATION_EPOCH_SCALE ||
      (current === base && trackedCount >= MAX_TAG_GENERATIONS)
    ) {
      epoch += 1;
      base = epoch * TAG_GENERATION_EPOCH_SCALE;
      trackedCount = 1;
      stored.clear();
      statements.push(
        db
          .prepare(
            "INSERT INTO page_cache_tag_generation_epoch (id, epoch) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET epoch = excluded.epoch",
          )
          .bind(epoch),
        db.prepare("DELETE FROM page_cache_tag_generations"),
        db
          .prepare("INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, ?)")
          .bind(tag, base + 1),
      );
    } else {
      statements.push(
        db
          .prepare(
            "INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, ?) ON CONFLICT(tag) DO UPDATE SET generation = excluded.generation",
          )
          .bind(tag, current + 1),
      );
      if (current === base) {
        trackedCount += 1;
      }
    }
  }
  await batchAll(db, statements);
}

export function createD1PageCacheStore(
  db: D1DatabaseLike,
  options: { encryption?: StoreEncryptionDeclaration } = {},
): PageCacheStore {
  const codec = createStoreValueCodec(options.encryption, "page-cache"),
    tracker = createExpiryTracker(),
    ensure = createD1SchemaGate(db, "page_cache", {
      afterMigrate: async () => {
        await db
          .prepare("DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)")
          .run();
        const row = await db
          .prepare("SELECT MIN(expires_at) AS earliest FROM page_cache")
          .first<{ earliest: unknown }>();
        tracker.reset(row?.earliest);
      },
      migrations: PAGE_CACHE_MIGRATIONS,
    });
  return {
    get: async (key): Promise<CachedPage | undefined> => {
      await ensure();
      const row = await db
        .prepare("SELECT value, expires_at FROM page_cache WHERE key = ?")
        .bind(key)
        .first<{ expires_at: unknown; value: unknown }>();
      if (row === null) {
        return undefined;
      }
      const page = await decodeStoredPage(codec, row.value, key, row.expires_at);
      if (page === undefined) {
        await db.batch([
          db.prepare("DELETE FROM page_cache WHERE key = ?").bind(key),
          db.prepare("DELETE FROM page_cache_tags WHERE key = ?").bind(key),
        ]);
      }
      return page;
    },
    invalidateTags: async (tags): Promise<void> => {
      await ensure();
      const unique = [...new Set(tags)];
      if (unique.length === 0) {
        return;
      }
      await batchAll(db, [
        ...unique.map((tag) =>
          db
            .prepare(
              "DELETE FROM page_cache WHERE key IN (SELECT key FROM page_cache_tags WHERE tag = ?)",
            )
            .bind(tag),
        ),
        db.prepare("DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)"),
      ]);
      await bumpD1TagGenerations(db, unique);
    },
    scope: "shared",
    set: async (key, value, setOptions): Promise<void> => {
      assertPageCacheSetOptions(setOptions);
      await ensure();
      if (setOptions.tagGenerations !== undefined) {
        const current = await d1TagGenerationsOf(db, setOptions.tags);
        if (
          current.some((generation, index) => generation !== setOptions.tagGenerations?.[index])
        ) {
          return;
        }
      }
      const now = Date.now(),
        expiresAt = now + setOptions.ttlMs,
        stored = await codec.encode(JSON.stringify(value), key),
        due = tracker.isDue(now),
        statements = [];
      if (due) {
        statements.push(
          db.prepare("DELETE FROM page_cache WHERE expires_at <= ?").bind(now),
          db.prepare("DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)"),
        );
      }
      statements.push(
        db
          .prepare(
            "INSERT INTO page_cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at",
          )
          .bind(key, stored, expiresAt),
        db.prepare("DELETE FROM page_cache_tags WHERE key = ?").bind(key),
        ...[...new Set(setOptions.tags)].map((tag) =>
          db.prepare("INSERT INTO page_cache_tags (tag, key) VALUES (?, ?)").bind(tag, key),
        ),
      );
      if (due) {
        statements.push(db.prepare("SELECT MIN(expires_at) AS earliest FROM page_cache"));
      }
      const results = await db.batch(statements);
      if (due) {
        tracker.reset(earliestFromD1Batch(results));
      }
      tracker.observe(expiresAt);
    },
    tagGenerations: async (tags): Promise<number[]> => {
      await ensure();
      return d1TagGenerationsOf(db, tags);
    },
  };
}
