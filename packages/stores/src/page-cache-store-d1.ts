import type { D1DatabaseLike, D1Value } from "@kamski-js/core";
import { earliestFromD1Batch, ExpiryTracker } from "./expiry-tracker.ts";
import { migrateD1Schema } from "./d1-migration.ts";

import {
  assertTagGenerations,
  decodeCachedPageRow,
  MAX_TAG_GENERATIONS,
  TAG_GENERATION_EPOCH_SCALE,
  tagGenerationValue,
  type CachedPage,
  type PageCacheSetOptions,
  type PageCacheStore,
} from "./page-cache-store.ts";

const EARLIEST_EXPIRY_SQL =
  "SELECT expires_at AS earliest FROM page_cache ORDER BY expires_at LIMIT 1";

const EPOCH_SQL = "SELECT epoch FROM page_cache_tag_generation_epoch WHERE id = 1";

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

function epochFromRow(row: Record<string, unknown> | undefined): number {
  const epoch = row?.epoch;
  return typeof epoch === "number" && Number.isInteger(epoch) && epoch >= 0 ? epoch : 0;
}

async function invalidateD1Tags(db: D1DatabaseLike, tags: readonly string[]): Promise<void> {
  const uniqueTags = [...new Set(tags)],
    reads = await db.batch([
      db.prepare(EPOCH_SQL),
      db.prepare("SELECT COUNT(*) AS count FROM page_cache_tag_generations"),
      ...uniqueTags.map((tag) =>
        db.prepare("SELECT generation FROM page_cache_tag_generations WHERE tag = ?").bind(tag),
      ),
    ]);
  let epoch = epochFromRow(reads[0]?.results[0]),
    tracked = Number(reads[1]?.results[0]?.count),
    reset = false;
  const trackedTags = new Set(
    uniqueTags.filter((_tag, index) => reads[index + 2]?.results[0] !== undefined),
  );
  let bumpedTags = [...uniqueTags];
  for (const tag of uniqueTags) {
    if (!trackedTags.has(tag)) {
      if (tracked >= MAX_TAG_GENERATIONS) {
        epoch += 1;
        tracked = 0;
        trackedTags.clear();
        reset = true;
        bumpedTags = uniqueTags.slice(uniqueTags.indexOf(tag));
      }
      tracked += 1;
      trackedTags.add(tag);
    }
  }
  await db.batch([
    ...(reset
      ? [
          db
            .prepare(
              "INSERT INTO page_cache_tag_generation_epoch (id, epoch) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET epoch = excluded.epoch",
            )
            .bind(epoch),
          db.prepare("DELETE FROM page_cache_tag_generations"),
        ]
      : []),
    ...bumpedTags.map((tag) =>
      db
        .prepare(
          "INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, 1) ON CONFLICT(tag) DO UPDATE SET generation = generation + 1",
        )
        .bind(tag),
    ),
    ...tags.flatMap((tag) => [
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
  ]);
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
        [
          "CREATE TABLE IF NOT EXISTS page_cache_tag_generations (tag TEXT PRIMARY KEY, generation INTEGER NOT NULL)",
        ],
        [
          "CREATE TABLE IF NOT EXISTS page_cache_tag_generation_epoch (id INTEGER PRIMARY KEY, epoch INTEGER NOT NULL)",
        ],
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
      await invalidateD1Tags(db, tags);
    },
    set: async (key: string, value: CachedPage, setOptions: PageCacheSetOptions): Promise<void> => {
      assertTagGenerations(setOptions.tags, setOptions.tagGenerations);
      await ensureSchema();
      const now = Date.now(),
        due = tracker.isDue(now),
        guard = generationGuard(setOptions.tags, setOptions.tagGenerations),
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
              `INSERT INTO page_cache (key, value, expires_at) SELECT ?, ?, ? WHERE ${guard.sql} ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
            )
            .bind(key, JSON.stringify(value), now + setOptions.ttlMs, ...guard.params),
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
          ...(due ? [db.prepare(EARLIEST_EXPIRY_SQL)] : []),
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
        db.prepare(EPOCH_SQL),
        ...tags.map((tag) =>
          db.prepare("SELECT generation FROM page_cache_tag_generations WHERE tag = ?").bind(tag),
        ),
      ]);
      const epoch = epochFromRow(results[0]?.results[0]);
      return tags.map((_tag, index) => {
        const generation = results[index + 1]?.results[0]?.generation;
        return tagGenerationValue(epoch, typeof generation === "number" ? generation : 0);
      });
    },
  };
}
