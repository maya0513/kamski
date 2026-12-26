import type { D1DatabaseLike, D1Value } from "@kamski-js/core";
import { createExpiryTracker, earliestFromD1Batch } from "./expiry-tracker.ts";
import { createD1SchemaGate } from "./d1-migration.ts";
import { createStoreValueCodec, type StoreEncryption } from "./store-encryption.ts";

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

const EPOCH_EXPRESSION =
  "COALESCE(CASE WHEN typeof((SELECT epoch FROM page_cache_tag_generation_epoch WHERE id = 1)) = 'integer' AND (SELECT epoch FROM page_cache_tag_generation_epoch WHERE id = 1) >= 0 THEN (SELECT epoch FROM page_cache_tag_generation_epoch WHERE id = 1) END, 0)";

function generationGuard(
  tags: readonly string[],
  snapshot: readonly number[] | undefined,
): { params: D1Value[]; sql: string } {
  if (snapshot === undefined || tags.length === 0) {
    return { params: [], sql: "1 = 1" };
  }
  return {
    params: tags.flatMap((tag, index) => [tag, tag, Number(snapshot[index])]),
    sql: tags
      .map(
        () =>
          `(${EPOCH_EXPRESSION} * ${TAG_GENERATION_EPOCH_SCALE} + COALESCE(CASE WHEN typeof((SELECT generation FROM page_cache_tag_generations WHERE tag = ?)) = 'integer' THEN (SELECT generation FROM page_cache_tag_generations WHERE tag = ?) END, 0)) = ?`,
      )
      .join(" AND "),
  };
}

async function invalidateD1Tags(db: D1DatabaseLike, tags: readonly string[]): Promise<void> {
  const uniqueTags = [...new Set(tags)],
    reads = await db.batch([
      db.prepare(TAG_GENERATION_EPOCH_SELECT_SQL),
      db.prepare(TAG_GENERATION_COUNT_SQL),
      ...uniqueTags.map((tag) => db.prepare(TAG_GENERATION_SELECT_SQL).bind(tag)),
    ]);
  let epoch = tagGenerationEpochOf(reads[0]?.results[0]?.epoch),
    tracked = Number(reads[1]?.results[0]?.count),
    reset = false;
  const counts = new Map<string, number>();
  for (const [index, tag] of uniqueTags.entries()) {
    const row = reads[index + 2]?.results[0];
    if (row !== undefined) {
      counts.set(tag, tagGenerationCountOf(row.generation));
    }
  }
  let bumpedTags = [...uniqueTags];
  for (const tag of uniqueTags) {
    const current = counts.get(tag);
    if (
      (current === undefined && tracked >= MAX_TAG_GENERATIONS) ||
      (current !== undefined && current + 1 >= TAG_GENERATION_EPOCH_SCALE)
    ) {
      epoch += 1;
      tracked = 1;
      counts.clear();
      counts.set(tag, 1);
      reset = true;
      bumpedTags = uniqueTags.slice(uniqueTags.indexOf(tag));
    } else if (current === undefined) {
      tracked += 1;
      counts.set(tag, 1);
    } else {
      counts.set(tag, current + 1);
    }
  }
  await db.batch([
    ...(reset
      ? [
          db.prepare(TAG_GENERATION_EPOCH_UPSERT_SQL).bind(epoch),
          db.prepare(TAG_GENERATION_CLEAR_SQL),
        ]
      : []),
    ...bumpedTags.map((tag) => db.prepare(TAG_GENERATION_BUMP_SQL).bind(tag)),
    ...tags.flatMap((tag) => [
      db.prepare(PAGE_CACHE_DELETE_TAGGED_SQL).bind(tag),
      db.prepare(PAGE_CACHE_TAGS_DELETE_TAGGED_SQL).bind(tag),
    ]),
  ]);
}

export function createD1PageCacheStore(
  db: D1DatabaseLike,
  options?: { encryption?: StoreEncryption | undefined },
): PageCacheStore {
  const codec = createStoreValueCodec(options?.encryption, "page-cache");
  const tracker = createExpiryTracker();
  const ensureSchema = createD1SchemaGate({
    afterMigrate: async (): Promise<void> => {
      await db.prepare(PAGE_CACHE_TAGS_PRUNE_SQL).run();
    },
    db,
    earliestSql: PAGE_CACHE_EARLIEST_SQL,
    migrations: PAGE_CACHE_MIGRATIONS,
    name: "page_cache",
    tracker,
  });
  const remove = async (key: string): Promise<void> => {
    await db.batch([
      db.prepare(PAGE_CACHE_DELETE_SQL).bind(key),
      db.prepare(PAGE_CACHE_TAGS_DELETE_SQL).bind(key),
    ]);
  };
  return {
    scope: "shared",
    get: async (key: string): Promise<CachedPage | undefined> => {
      await ensureSchema();
      const row = await db
        .prepare(PAGE_CACHE_SELECT_SQL)
        .bind(key)
        .first<{ value: unknown; expires_at: unknown }>();
      if (row === null) {
        return undefined;
      }
      const decoded =
        typeof row.value === "string" ? await codec.decode(row.value, key) : undefined;
      const page = decodeCachedPageRow(decoded, row.expires_at);
      if (page === undefined) {
        await remove(key);
      }
      return page;
    },
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      await ensureSchema();
      await invalidateD1Tags(db, tags);
    },
    set: async (key: string, value: CachedPage, setOptions: PageCacheSetOptions): Promise<void> => {
      assertTagGenerations(setOptions.tags, setOptions.tagGenerations);
      await ensureSchema();
      const now = Date.now(),
        due = tracker.isDue(now),
        guard = generationGuard(setOptions.tags, setOptions.tagGenerations),
        encoded = await codec.encode(JSON.stringify(value), key),
        results = await db.batch([
          ...(due
            ? [
                db.prepare(PAGE_CACHE_TAGS_SWEEP_SQL).bind(now),
                db.prepare(PAGE_CACHE_SWEEP_SQL).bind(now),
              ]
            : []),
          db
            .prepare(
              `INSERT INTO page_cache (key, value, expires_at) SELECT ?, ?, ? WHERE ${guard.sql} ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
            )
            .bind(key, encoded, now + setOptions.ttlMs, ...guard.params),
          db
            .prepare(`DELETE FROM page_cache_tags WHERE key = ? AND ${guard.sql}`)
            .bind(key, ...guard.params),
          ...setOptions.tags.map((tag) =>
            db
              .prepare(
                `INSERT OR IGNORE INTO page_cache_tags (tag, key) SELECT ?, ? WHERE ${guard.sql}`,
              )
              .bind(tag, key, ...guard.params),
          ),
          ...(due ? [db.prepare(PAGE_CACHE_EARLIEST_SQL)] : []),
        ]);
      if (due) {
        tracker.reset(earliestFromD1Batch(results));
      } else {
        tracker.observe(now + setOptions.ttlMs);
      }
    },
    tagGenerations: async (tags: readonly string[]): Promise<number[]> => {
      await ensureSchema();
      if (tags.length === 0) {
        return [];
      }
      const results = await db.batch([
        db.prepare(TAG_GENERATION_EPOCH_SELECT_SQL),
        ...tags.map((tag) => db.prepare(TAG_GENERATION_SELECT_SQL).bind(tag)),
      ]);
      const epoch = tagGenerationEpochOf(results[0]?.results[0]?.epoch);
      return tags.map((_tag, index) => {
        const generation = results[index + 1]?.results[0]?.generation;
        return tagGenerationValue(epoch, tagGenerationCountOf(generation));
      });
    },
  };
}
