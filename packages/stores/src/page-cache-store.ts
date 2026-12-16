import { assertPositiveInteger } from "@kamski-js/core/internal";
import { createStoreValueCodec, type StoreEncryption } from "./store-encryption.ts";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  tags: readonly string[];
  bytes: number;
  order: number;
}

export const MAX_PAGE_CACHE_BYTES = 32 * 1024 * 1024;

export const MAX_TAG_GENERATIONS = 4096;

export const TAG_GENERATION_EPOCH_SCALE = 2 ** 32;

export function tagGenerationEpochOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

export function tagGenerationCountOf(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

export function tagGenerationValue(epoch: number, count: number): number {
  return epoch * TAG_GENERATION_EPOCH_SCALE + count;
}

const NO_TAGS: readonly string[] = [];

function defaultSizeOf(value: unknown): number {
  return typeof value === "string" ? value.length : 0;
}

function sameTags(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((tag, index) => tag === b[index]);
}

export class PageCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly generations = new Map<string, number>();
  private generationEpoch = 0;
  private readonly keysByTag = new Map<string, Set<string>>();
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly sizeOf: (value: T) => number;
  private orderKeys: string[] = [];
  private orderSeqs: number[] = [];
  private orderHead = 0;
  private nextOrder = 0;
  private totalBytes = 0;

  public constructor(
    maxEntries = 1000,
    maxBytes: number = MAX_PAGE_CACHE_BYTES,
    sizeOf: (value: T) => number = defaultSizeOf,
  ) {
    assertPositiveInteger("page cache store maxEntries", maxEntries);
    assertPositiveInteger("page cache store maxBytes", maxBytes);
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.sizeOf = sizeOf;
  }

  private unindex(key: string, tags: readonly string[]): void {
    for (const tag of tags) {
      const keys = this.keysByTag.get(tag);
      if (keys !== undefined) {
        keys.delete(key);
        if (keys.size === 0) {
          this.keysByTag.delete(tag);
        }
      }
    }
  }

  private recordOrder(key: string, order: number): void {
    this.orderKeys.push(key);
    this.orderSeqs.push(order);
    if (this.orderKeys.length > 8192) {
      const live = [...this.entries].toSorted((a, b) => a[1].order - b[1].order);
      this.orderKeys = live.map(([liveKey]) => liveKey);
      this.orderSeqs = live.map(([, entry]) => entry.order);
      this.orderHead = 0;
    } else if (this.orderHead >= 1024 && this.orderHead * 2 >= this.orderKeys.length) {
      this.orderKeys = this.orderKeys.slice(this.orderHead);
      this.orderSeqs = this.orderSeqs.slice(this.orderHead);
      this.orderHead = 0;
    }
  }

  private evictOldest(): void {
    while (this.orderHead < this.orderKeys.length) {
      const key = this.orderKeys[this.orderHead] as string,
        order = this.orderSeqs[this.orderHead] as number;
      this.orderHead += 1;
      const entry = this.entries.get(key);
      if (entry?.order === order) {
        this.remove(key, entry);
        return;
      }
    }
  }

  private remove(key: string, entry: CacheEntry<T>): void {
    this.entries.delete(key);
    this.totalBytes -= entry.bytes;
    this.unindex(key, entry.tags);
  }

  public get(key: string, now: number): T | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return undefined;
    }
    if (entry.expiresAt <= now) {
      this.remove(key, entry);
      return undefined;
    }
    return entry.value;
  }

  public tagGenerations(tags: readonly string[]): number[] {
    return tags.map((tag) =>
      tagGenerationValue(this.generationEpoch, this.generations.get(tag) ?? 0),
    );
  }

  public set(
    key: string,
    value: T,
    options: {
      ttlMs: number;
      tags: readonly string[];
      now: number;
      tagGenerations?: readonly number[] | undefined;
    },
  ): void {
    assertTagGenerations(options.tags, options.tagGenerations);
    const snapshot = options.tagGenerations;
    if (
      snapshot !== undefined &&
      options.tags.some(
        (tag, index) =>
          tagGenerationValue(this.generationEpoch, this.generations.get(tag) ?? 0) !==
          snapshot[index],
      )
    ) {
      return;
    }
    const bytes = this.sizeOf(value),
      previous = this.entries.get(key);
    if (
      previous !== undefined &&
      bytes <= this.maxBytes &&
      this.totalBytes - previous.bytes + bytes <= this.maxBytes &&
      sameTags(previous.tags, options.tags)
    ) {
      const order = this.nextOrder;
      this.nextOrder += 1;
      this.entries.set(key, {
        bytes,
        expiresAt: options.now + options.ttlMs,
        order,
        tags: previous.tags,
        value,
      });
      this.recordOrder(key, order);
      this.totalBytes += bytes - previous.bytes;
      return;
    }
    if (previous !== undefined) {
      this.remove(key, previous);
    }
    if (bytes > this.maxBytes) {
      return;
    }
    while (this.entries.size >= this.maxEntries || this.totalBytes + bytes > this.maxBytes) {
      this.evictOldest();
    }
    const order = this.nextOrder;
    this.nextOrder += 1;
    this.entries.set(key, {
      bytes,
      expiresAt: options.now + options.ttlMs,
      order,
      tags: options.tags.length === 0 ? NO_TAGS : [...options.tags],
      value,
    });
    this.recordOrder(key, order);
    this.totalBytes += bytes;
    for (const tag of options.tags) {
      let keys = this.keysByTag.get(tag);
      if (keys === undefined) {
        keys = new Set();
        this.keysByTag.set(tag, keys);
      }
      keys.add(key);
    }
  }

  public invalidateTags(tags: readonly string[]): void {
    for (const tag of tags.length <= 1 ? tags : new Set(tags)) {
      if (!this.generations.has(tag) && this.generations.size >= MAX_TAG_GENERATIONS) {
        this.generationEpoch += 1;
        this.generations.clear();
      }
      this.generations.set(tag, (this.generations.get(tag) ?? 0) + 1);
    }
    for (const tag of tags) {
      const keys = this.keysByTag.get(tag);
      if (keys !== undefined) {
        this.keysByTag.delete(tag);
        for (const key of keys) {
          const entry = this.entries.get(key) as CacheEntry<T>;
          this.entries.delete(key);
          this.totalBytes -= entry.bytes;
          this.unindex(key, entry.tags);
        }
      }
    }
  }

  public clear(): void {
    this.entries.clear();
    this.keysByTag.clear();
    this.orderKeys.length = 0;
    this.orderSeqs.length = 0;
    this.orderHead = 0;
    this.totalBytes = 0;
  }

  public get size(): number {
    return this.entries.size;
  }
}

export interface CachedPage {
  title: string;
  meta: { description?: string; image?: string } | undefined;
  page: {
    bodyHtml: string;
    islands: { id: number; name: string; src: string; trigger: string; props: string }[];
  };
}

export interface PageCacheSetOptions {
  ttlMs: number;
  tags: readonly string[];
  tagGenerations?: readonly number[] | undefined;
}

export interface PageCacheStore {
  get(key: string): Promise<CachedPage | undefined>;
  set(key: string, value: CachedPage, options: PageCacheSetOptions): Promise<void>;
  invalidateTags(tags: readonly string[]): Promise<void>;
  tagGenerations?: ((tags: readonly string[]) => Promise<number[]>) | undefined;
}

export function assertTagGenerations(
  tags: readonly string[],
  tagGenerations: readonly number[] | undefined,
): void {
  if (tagGenerations === undefined) {
    return;
  }
  if (tagGenerations.some((generation) => typeof generation !== "number")) {
    throw new TypeError(
      "page cache tagGenerations must hold one non-negative integer generation per tag",
    );
  }
  if (
    tagGenerations.length !== tags.length ||
    tagGenerations.some((generation) => !Number.isInteger(generation) || generation < 0)
  ) {
    throw new Error(
      "page cache tagGenerations must hold one non-negative integer generation per tag",
    );
  }
}

function cachedPageBytes(value: CachedPage): number {
  let bytes = value.title.length + value.page.bodyHtml.length;
  for (const island of value.page.islands) {
    bytes += island.name.length + island.src.length + island.trigger.length + island.props.length;
  }
  if (value.meta !== undefined) {
    bytes += JSON.stringify(value.meta).length;
  }
  return bytes;
}

export function createMemoryPageCacheStore(
  maxBytes: number = MAX_PAGE_CACHE_BYTES,
  storeOptions?: { encryption?: StoreEncryption | undefined },
): PageCacheStore {
  const codec = createStoreValueCodec(storeOptions?.encryption, "page-cache");
  const cache = new PageCache<CachedPage | string>(1000, maxBytes, (value) =>
    typeof value === "string" ? value.length : cachedPageBytes(value),
  );
  return {
    get: async (key: string): Promise<CachedPage | undefined> => {
      const stored = cache.get(key, Date.now());
      if (!codec.encrypted) {
        return stored as CachedPage | undefined;
      }
      return stored === undefined
        ? undefined
        : decodeCachedPageRow(await codec.decode(stored as string, key), Number.POSITIVE_INFINITY);
    },
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      cache.invalidateTags(tags);
    },
    set: async (key: string, value: CachedPage, options: PageCacheSetOptions): Promise<void> => {
      cache.set(key, codec.encrypted ? await codec.encode(JSON.stringify(value), key) : value, {
        now: Date.now(),
        tagGenerations: options.tagGenerations,
        tags: options.tags,
        ttlMs: options.ttlMs,
      });
    },
    tagGenerations: async (tags: readonly string[]): Promise<number[]> =>
      cache.tagGenerations(tags),
  };
}

export function validateCachedPage(value: unknown): CachedPage | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const candidate = value as Record<string, unknown>,
    page: unknown = candidate.page;
  if (
    typeof candidate.title !== "string" ||
    typeof page !== "object" ||
    page === null ||
    typeof (page as Record<string, unknown>).bodyHtml !== "string" ||
    !Array.isArray((page as Record<string, unknown>).islands)
  ) {
    return undefined;
  }
  return value as CachedPage;
}

export function decodeCachedPageRow(value: unknown, expiresAt: unknown): CachedPage | undefined {
  if (typeof expiresAt !== "number" || expiresAt <= Date.now()) {
    return undefined;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return validateCachedPage(parsed);
  } catch {
    return undefined;
  }
}

export const PAGE_CACHE_EARLIEST_SQL =
  "SELECT expires_at AS earliest FROM page_cache ORDER BY expires_at LIMIT 1";

export const PAGE_CACHE_MIGRATIONS: readonly (readonly string[])[] = [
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
];

export const PAGE_CACHE_SELECT_SQL = "SELECT value, expires_at FROM page_cache WHERE key = ?";
export const PAGE_CACHE_DELETE_SQL = "DELETE FROM page_cache WHERE key = ?";
export const PAGE_CACHE_TAGS_DELETE_SQL = "DELETE FROM page_cache_tags WHERE key = ?";
export const PAGE_CACHE_SWEEP_SQL = "DELETE FROM page_cache WHERE expires_at <= ?";
export const PAGE_CACHE_TAGS_SWEEP_SQL =
  "DELETE FROM page_cache_tags WHERE key IN (SELECT key FROM page_cache WHERE expires_at <= ?)";
export const PAGE_CACHE_DELETE_TAGGED_SQL =
  "DELETE FROM page_cache WHERE key IN (SELECT key FROM page_cache_tags WHERE tag = ?)";
export const PAGE_CACHE_TAGS_DELETE_TAGGED_SQL =
  "DELETE FROM page_cache_tags WHERE key IN (SELECT key FROM page_cache_tags WHERE tag = ?)";
export const PAGE_CACHE_TAGS_PRUNE_SQL =
  "DELETE FROM page_cache_tags WHERE key NOT IN (SELECT key FROM page_cache)";
export const TAG_GENERATION_SELECT_SQL =
  "SELECT generation FROM page_cache_tag_generations WHERE tag = ?";
export const TAG_GENERATION_BUMP_SQL =
  "INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, 1) ON CONFLICT(tag) DO UPDATE SET generation = generation + 1";
export const TAG_GENERATION_COUNT_SQL = "SELECT COUNT(*) AS count FROM page_cache_tag_generations";
export const TAG_GENERATION_CLEAR_SQL = "DELETE FROM page_cache_tag_generations";
export const TAG_GENERATION_EPOCH_SELECT_SQL =
  "SELECT epoch FROM page_cache_tag_generation_epoch WHERE id = 1";
export const TAG_GENERATION_EPOCH_UPSERT_SQL =
  "INSERT INTO page_cache_tag_generation_epoch (id, epoch) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET epoch = excluded.epoch";
