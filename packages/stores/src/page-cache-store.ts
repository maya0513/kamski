import { assertPositiveInteger } from "@kamski-js/core/internal";
import { createStoreValueCodec, type StoreEncryption } from "./store-encryption.ts";
import {
  assertTagGenerations,
  bumpTagGenerations,
  initialTagGenerationState,
  tagGenerationsMatch,
  tagGenerationsOf,
  type TagGenerationState,
} from "./tag-generations.ts";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  tags: readonly string[];
  bytes: number;
  order: number;
}

export const MAX_PAGE_CACHE_BYTES = 32 * 1024 * 1024;

const NO_TAGS: readonly string[] = [];

function defaultSizeOf(value: unknown): number {
  return typeof value === "string" ? value.length : 0;
}

function sameTags(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((tag, index) => tag === b[index]);
}

export interface PageCache<T> {
  clear(): void;
  get(key: string, now: number): T | undefined;
  invalidateTags(tags: readonly string[]): void;
  set(
    key: string,
    value: T,
    options: {
      ttlMs: number;
      tags: readonly string[];
      now: number;
      tagGenerations?: readonly number[] | undefined;
    },
  ): void;
  readonly size: number;
  tagGenerations(tags: readonly string[]): number[];
}

interface PageCacheState<T> {
  entries: Map<string, CacheEntry<T>>;
  generation: TagGenerationState;
  keysByTag: Map<string, Set<string>>;
  maxBytes: number;
  maxEntries: number;
  nextOrder: number;
  orderHead: number;
  orderKeys: string[];
  orderSeqs: number[];
  sizeOf(value: T): number;
  totalBytes: number;
}

function unindex<T>(state: PageCacheState<T>, key: string, tags: readonly string[]): void {
  for (const tag of tags) {
    const keys = state.keysByTag.get(tag);
    if (keys !== undefined) {
      keys.delete(key);
      if (keys.size === 0) {
        state.keysByTag.delete(tag);
      }
    }
  }
}

function recordOrder<T>(state: PageCacheState<T>, key: string, order: number): void {
  state.orderKeys.push(key);
  state.orderSeqs.push(order);
  if (state.orderKeys.length > 8192) {
    const live = [...state.entries].toSorted((a, b) => a[1].order - b[1].order);
    state.orderKeys = live.map(([liveKey]) => liveKey);
    state.orderSeqs = live.map(([, entry]) => entry.order);
    state.orderHead = 0;
  } else if (state.orderHead >= 1024 && state.orderHead * 2 >= state.orderKeys.length) {
    state.orderKeys = state.orderKeys.slice(state.orderHead);
    state.orderSeqs = state.orderSeqs.slice(state.orderHead);
    state.orderHead = 0;
  }
}

function removeEntry<T>(state: PageCacheState<T>, key: string, entry: CacheEntry<T>): void {
  state.entries.delete(key);
  state.totalBytes -= entry.bytes;
  unindex(state, key, entry.tags);
}

function evictOldest<T>(state: PageCacheState<T>): void {
  while (state.orderHead < state.orderKeys.length) {
    const key = state.orderKeys[state.orderHead] as string,
      order = state.orderSeqs[state.orderHead] as number;
    state.orderHead += 1;
    const entry = state.entries.get(key);
    if (entry?.order === order) {
      removeEntry(state, key, entry);
      return;
    }
  }
}

function getEntry<T>(state: PageCacheState<T>, key: string, now: number): T | undefined {
  const entry = state.entries.get(key);
  if (entry === undefined) {
    return undefined;
  }
  if (entry.expiresAt <= now) {
    removeEntry(state, key, entry);
    return undefined;
  }
  return entry.value;
}

function setEntry<T>(
  state: PageCacheState<T>,
  args: {
    key: string;
    options: {
      ttlMs: number;
      tags: readonly string[];
      now: number;
      tagGenerations?: readonly number[] | undefined;
    };
    value: T;
  },
): void {
  const { key, options, value } = args;
  assertTagGenerations(options.tags, options.tagGenerations);
  const snapshot = options.tagGenerations;
  if (
    snapshot !== undefined &&
    !tagGenerationsMatch(state.generation, { snapshot, tags: options.tags })
  ) {
    return;
  }
  const bytes = state.sizeOf(value),
    previous = state.entries.get(key);
  if (
    previous !== undefined &&
    bytes <= state.maxBytes &&
    state.totalBytes - previous.bytes + bytes <= state.maxBytes &&
    sameTags(previous.tags, options.tags)
  ) {
    const order = state.nextOrder;
    state.nextOrder += 1;
    state.entries.set(key, {
      bytes,
      expiresAt: options.now + options.ttlMs,
      order,
      tags: previous.tags,
      value,
    });
    recordOrder(state, key, order);
    state.totalBytes += bytes - previous.bytes;
    return;
  }
  if (previous !== undefined) {
    removeEntry(state, key, previous);
  }
  if (bytes > state.maxBytes) {
    return;
  }
  while (state.entries.size >= state.maxEntries || state.totalBytes + bytes > state.maxBytes) {
    evictOldest(state);
  }
  const order = state.nextOrder;
  state.nextOrder += 1;
  state.entries.set(key, {
    bytes,
    expiresAt: options.now + options.ttlMs,
    order,
    tags: options.tags.length === 0 ? NO_TAGS : [...options.tags],
    value,
  });
  recordOrder(state, key, order);
  state.totalBytes += bytes;
  for (const tag of options.tags) {
    let keys = state.keysByTag.get(tag);
    if (keys === undefined) {
      keys = new Set();
      state.keysByTag.set(tag, keys);
    }
    keys.add(key);
  }
}

function invalidateTags<T>(state: PageCacheState<T>, tags: readonly string[]): void {
  state.generation = bumpTagGenerations(state.generation, tags);
  for (const tag of tags) {
    const keys = state.keysByTag.get(tag);
    if (keys !== undefined) {
      state.keysByTag.delete(tag);
      for (const key of keys) {
        const entry = state.entries.get(key) as CacheEntry<T>;
        state.entries.delete(key);
        state.totalBytes -= entry.bytes;
        unindex(state, key, entry.tags);
      }
    }
  }
}

function clearEntries<T>(state: PageCacheState<T>): void {
  state.entries.clear();
  state.keysByTag.clear();
  state.orderKeys.length = 0;
  state.orderSeqs.length = 0;
  state.orderHead = 0;
  state.totalBytes = 0;
}

export function createPageCache<T>(
  maxEntries = 1000,
  maxBytes: number = MAX_PAGE_CACHE_BYTES,
  sizeOf: (value: T) => number = defaultSizeOf,
): PageCache<T> {
  assertPositiveInteger("page cache store maxEntries", maxEntries);
  assertPositiveInteger("page cache store maxBytes", maxBytes);
  const state: PageCacheState<T> = {
    entries: new Map(),
    generation: initialTagGenerationState(),
    keysByTag: new Map(),
    maxBytes,
    maxEntries,
    nextOrder: 0,
    orderHead: 0,
    orderKeys: [],
    orderSeqs: [],
    sizeOf,
    totalBytes: 0,
  };
  return {
    clear: (): void => {
      clearEntries(state);
    },
    get: (key: string, now: number): T | undefined => getEntry(state, key, now),
    invalidateTags: (tags: readonly string[]): void => {
      invalidateTags(state, tags);
    },
    set: (key, value, options): void => {
      setEntry(state, { key, options, value });
    },
    get size(): number {
      return state.entries.size;
    },
    tagGenerations: (tags: readonly string[]): number[] => tagGenerationsOf(state.generation, tags),
  };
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
  const cache = createPageCache<CachedPage | string>(1000, maxBytes, (value) =>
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
