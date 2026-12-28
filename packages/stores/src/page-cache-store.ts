import type { StoreScope } from "@kamski-js/core";
import { isRecord } from "@kamski-js/core/internal";
import {
  createStoreValueCodec,
  type StoreEncryptionDeclaration,
  type StoreValueCodec,
} from "./store-encryption.ts";
import {
  assertTagGenerations,
  bumpTagGenerations,
  initialTagGenerationState,
  tagGenerationsMatch,
  tagGenerationsOf,
  type TagGenerationState,
} from "./tag-generations.ts";

export const MAX_PAGE_CACHE_BYTES = 33_554_432;

export interface CachedPageIsland {
  id: number;
  name: string;
  props: string;
  src: string;
  trigger: string;
}

export interface CachedPage {
  meta?: unknown;
  page: { bodyHtml: string; islands: CachedPageIsland[] };
  title: string;
}

export interface PageCacheSetOptions {
  tagGenerations?: readonly number[] | undefined;
  tags: readonly string[];
  ttlMs: number;
}

export interface PageCacheStore {
  readonly scope: StoreScope;
  get(key: string): Promise<CachedPage | undefined>;
  invalidateTags(tags: readonly string[]): Promise<void>;
  set(key: string, value: CachedPage, options: PageCacheSetOptions): Promise<void>;
  tagGenerations?: ((tags: readonly string[]) => Promise<number[]>) | undefined;
}

export function validateCachedPage(value: unknown): CachedPage | undefined {
  if (!isRecord(value) || typeof value.title !== "string" || !isRecord(value.page)) {
    return undefined;
  }
  const { page } = value;
  if (typeof page.bodyHtml !== "string" || !Array.isArray(page.islands)) {
    return undefined;
  }
  return value as unknown as CachedPage;
}

export function decodeCachedPageRow(
  value: unknown,
  expiresAt: unknown,
  now: number = Date.now(),
): CachedPage | undefined {
  if (
    typeof value !== "string" ||
    typeof expiresAt !== "number" ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= now
  ) {
    return undefined;
  }
  try {
    return validateCachedPage(JSON.parse(value));
  } catch {
    return undefined;
  }
}

export async function decodeStoredPage(
  codec: StoreValueCodec,
  value: unknown,
  key: string,
  expiresAt: unknown,
): Promise<CachedPage | undefined> {
  if (typeof value !== "string") {
    return undefined;
  }
  const decoded = await codec.decode(value, key);
  return decoded === undefined ? undefined : decodeCachedPageRow(decoded, expiresAt);
}

function metaBytes(value: unknown): number {
  if (typeof value === "string") {
    return value.length;
  }
  if (isRecord(value)) {
    return Object.values(value).reduce<number>((total, item) => total + metaBytes(item), 0);
  }
  return 0;
}

export function cachedPageBytes(page: CachedPage): number {
  return (
    page.title.length +
    page.page.bodyHtml.length +
    page.page.islands.reduce((total, island) => total + metaBytes(island), 0) +
    metaBytes(page.meta)
  );
}

function valueBytes(value: unknown): number {
  if (typeof value === "string") {
    return value.length;
  }
  const page = validateCachedPage(value);
  return page === undefined ? JSON.stringify(value).length : cachedPageBytes(page);
}

export interface PageCache<T> {
  readonly size: number;
  clear(): void;
  delete(key: string): void;
  get(key: string, now: number): T | undefined;
  invalidateTags(tags: readonly string[]): void;
  set(
    key: string,
    value: T,
    options: {
      now: number;
      tagGenerations?: readonly number[] | undefined;
      tags: readonly string[];
      ttlMs: number;
    },
  ): boolean;
  tagGenerations(tags: readonly string[]): number[];
}

interface PageCacheEntry<T> {
  bytes: number;
  expiresAt: number;
  tags: string[];
  value: T;
}

export function createPageCache<T>(
  maxEntries = 10_000,
  maxBytes = MAX_PAGE_CACHE_BYTES,
): PageCache<T> {
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new Error("page cache maxEntries must be a positive integer");
  }
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new Error("page cache maxBytes must be a positive integer");
  }
  const entries = new Map<string, PageCacheEntry<T>>(),
    tagIndex = new Map<string, Set<string>>();
  let generations: TagGenerationState = initialTagGenerationState(),
    totalBytes = 0;
  const remove = (key: string): void => {
    const entry = entries.get(key);
    if (entry === undefined) {
      return;
    }
    entries.delete(key);
    totalBytes -= entry.bytes;
    for (const tag of entry.tags) {
      const keys = tagIndex.get(tag);
      keys?.delete(key);
      if (keys?.size === 0) {
        tagIndex.delete(tag);
      }
    }
  };
  return {
    clear: (): void => {
      entries.clear();
      tagIndex.clear();
      totalBytes = 0;
    },
    delete: remove,
    get: (key, now): T | undefined => {
      const entry = entries.get(key);
      if (entry === undefined) {
        return undefined;
      }
      if (entry.expiresAt <= now) {
        remove(key);
        return undefined;
      }
      return entry.value;
    },
    invalidateTags: (tags): void => {
      generations = bumpTagGenerations(generations, tags);
      for (const tag of new Set(tags)) {
        for (const key of new Set(tagIndex.get(tag))) {
          remove(key);
        }
      }
    },
    set: (key, value, options): boolean => {
      if (options.tagGenerations !== undefined) {
        assertTagGenerations(options.tags, options.tagGenerations);
        if (
          !tagGenerationsMatch(generations, {
            snapshot: options.tagGenerations,
            tags: options.tags,
          })
        ) {
          return false;
        }
      }
      const bytes = valueBytes(value);
      remove(key);
      if (bytes > maxBytes) {
        return false;
      }
      const tags = [...new Set(options.tags)];
      entries.set(key, {
        bytes,
        expiresAt: options.now + options.ttlMs,
        tags,
        value,
      });
      totalBytes += bytes;
      for (const tag of tags) {
        const keys = tagIndex.get(tag) ?? new Set<string>();
        keys.add(key);
        tagIndex.set(tag, keys);
      }
      for (;;) {
        if (entries.size <= maxEntries && totalBytes <= maxBytes) {
          break;
        }
        remove(entries.keys().next().value as string);
      }
      return true;
    },
    get size(): number {
      return entries.size;
    },
    tagGenerations: (tags) => tagGenerationsOf(generations, tags),
  };
}

export function assertPageCacheSetOptions(options: PageCacheSetOptions): void {
  if (options.tagGenerations !== undefined) {
    assertTagGenerations(options.tags, options.tagGenerations);
  }
}

export function createMemoryPageCacheStore(
  maxBytes = MAX_PAGE_CACHE_BYTES,
  options: { encryption?: StoreEncryptionDeclaration } = {},
): PageCacheStore {
  const codec = createStoreValueCodec(options.encryption, "page-cache"),
    cache = createPageCache<CachedPage | string>(10_000, maxBytes);
  return {
    get: async (key): Promise<CachedPage | undefined> => {
      const value = cache.get(key, Date.now());
      if (value === undefined) {
        return undefined;
      }
      if (!codec.encrypted) {
        return validateCachedPage(structuredClone(value));
      }
      const page = await decodeStoredPage(codec, value, key, Date.now() + 60_000);
      if (page === undefined) {
        cache.delete(key);
      }
      return page;
    },
    invalidateTags: async (tags): Promise<void> => {
      cache.invalidateTags(tags);
    },
    scope: "process",
    set: async (key, value, setOptions): Promise<void> => {
      assertPageCacheSetOptions(setOptions);
      const stored = codec.encrypted
        ? await codec.encode(JSON.stringify(value), key)
        : structuredClone(value);
      cache.set(key, stored, { ...setOptions, now: Date.now() });
    },
    tagGenerations: async (tags) => cache.tagGenerations(tags),
  };
}
