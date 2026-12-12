import type { PageMeta } from "./manifest.ts";
import type { NormalizedPageCache } from "./load.ts";
import type { RenderedPage } from "../render/render.ts";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  tags: readonly string[];
  bytes: number;
}

export const MAX_PAGE_CACHE_BYTES = 32 * 1024 * 1024;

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
  private readonly keysByTag = new Map<string, Set<string>>();
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly sizeOf: (value: T) => number;
  private totalBytes = 0;

  public constructor(
    maxEntries = 1000,
    maxBytes: number = MAX_PAGE_CACHE_BYTES,
    sizeOf: (value: T) => number = defaultSizeOf,
  ) {
    if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
      throw new TypeError("maxEntries must be a positive integer");
    }
    if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
      throw new TypeError("maxBytes must be a positive integer");
    }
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
    return tags.map((tag) => this.generations.get(tag) ?? 0);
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
      options.tags.some((tag, index) => (this.generations.get(tag) ?? 0) !== snapshot[index])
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
      this.entries.delete(key);
      this.entries.set(key, {
        bytes,
        expiresAt: options.now + options.ttlMs,
        tags: previous.tags,
        value,
      });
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
      const oldest = String(this.entries.keys().next().value),
        evicted = this.entries.get(oldest) as CacheEntry<T>;
      this.remove(oldest, evicted);
    }
    this.entries.set(key, {
      bytes,
      expiresAt: options.now + options.ttlMs,
      tags: options.tags.length === 0 ? NO_TAGS : [...options.tags],
      value,
    });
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
    this.totalBytes = 0;
  }

  public get size(): number {
    return this.entries.size;
  }
}

export function cacheKeyFor(
  base: string,
  request: Request,
  declaration: NormalizedPageCache,
): string {
  if (declaration.varyQuery.length === 0 && declaration.varyHeaders.length === 0) {
    return base;
  }
  const searchParams =
    declaration.varyQuery.length === 0 ? null : new URL(request.url).searchParams;
  let key = base;
  if (searchParams !== null) {
    for (const name of declaration.varyQuery) {
      const values = searchParams.getAll(name);
      key += `\n${values.length}`;
      for (const value of values) {
        key += `\n${value.length}:${value}`;
      }
    }
  }
  for (const name of declaration.varyHeaders) {
    const value = request.headers.get(name);
    key += value === null ? "\n-" : `\n${value.length}:${value}`;
  }
  return key;
}

export function requestMayUseCache(request: Request, declaration: NormalizedPageCache): boolean {
  if (request.method !== "GET") {
    return false;
  }
  if (request.headers.get("authorization") !== null || request.headers.get("cookie") !== null) {
    return false;
  }
  if (!request.url.includes("?")) {
    return true;
  }
  return declaration.varyQuery.length > 0;
}

export interface CachedPage {
  title: string;
  meta: PageMeta | undefined;
  page: RenderedPage;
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
  if (
    tagGenerations.length !== tags.length ||
    tagGenerations.some((generation) => !Number.isInteger(generation) || generation < 0)
  ) {
    throw new TypeError(
      "page cache tagGenerations must hold one non-negative integer generation per tag",
    );
  }
}

export type PageCacheStoreDeclaration = PageCacheStore | ((env: unknown) => PageCacheStore);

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
): PageCacheStore {
  const cache = new PageCache<CachedPage>(1000, maxBytes, cachedPageBytes);
  return {
    get: async (key: string): Promise<CachedPage | undefined> => cache.get(key, Date.now()),
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      cache.invalidateTags(tags);
    },
    set: async (key: string, value: CachedPage, options: PageCacheSetOptions): Promise<void> => {
      cache.set(key, value, {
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

function isPageCacheStore(value: unknown): value is PageCacheStore {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.get === "function" &&
    typeof candidate.set === "function" &&
    typeof candidate.invalidateTags === "function"
  );
}

export function assertPageCacheStoreDeclaration(declaration: unknown): void {
  if (typeof declaration === "function" || isPageCacheStore(declaration)) {
    return;
  }
  throw new Error(
    "kamski server file pageCacheStore must be a page cache store (get/set/invalidateTags) or a function returning one",
  );
}

export function resolvePageCacheStore(declaration: unknown, env: unknown): PageCacheStore {
  assertPageCacheStoreDeclaration(declaration);
  const store =
    typeof declaration === "function"
      ? (declaration as (env: unknown) => unknown)(env)
      : declaration;
  if (!isPageCacheStore(store)) {
    throw new Error(
      "kamski server file pageCacheStore must resolve to a page cache store (get/set/invalidateTags)",
    );
  }
  return store;
}

export function createPrefixedPageCacheStore(
  store: PageCacheStore,
  prefix: string,
): PageCacheStore {
  const innerTagGenerations = store.tagGenerations;
  return {
    get: async (key: string): Promise<CachedPage | undefined> => store.get(`${prefix}${key}`),
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      await store.invalidateTags(tags.map((tag) => `${prefix}${tag}`));
    },
    set: async (key: string, value: CachedPage, options: PageCacheSetOptions): Promise<void> => {
      await store.set(`${prefix}${key}`, value, {
        tagGenerations: options.tagGenerations,
        tags: options.tags.map((tag) => `${prefix}${tag}`),
        ttlMs: options.ttlMs,
      });
    },
    ...(innerTagGenerations === undefined
      ? {}
      : {
          tagGenerations: async (tags: readonly string[]): Promise<number[]> =>
            innerTagGenerations(tags.map((tag) => `${prefix}${tag}`)),
        }),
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
