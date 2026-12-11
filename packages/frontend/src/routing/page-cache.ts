import type { PageMeta } from "./manifest.ts";
import type { NormalizedPageCache } from "./load.ts";
import type { RenderedPage } from "../render/render.ts";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  tags: readonly string[];
}

export class PageCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;

  public constructor(maxEntries = 1000) {
    if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
      throw new TypeError("maxEntries must be a positive integer");
    }
    this.maxEntries = maxEntries;
  }
  private readonly keysByTag = new Map<string, Set<string>>();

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

  public get(key: string, now: number): T | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return undefined;
    }
    if (entry.expiresAt <= now) {
      this.entries.delete(key);
      this.unindex(key, entry.tags);
      return undefined;
    }
    return entry.value;
  }

  public set(
    key: string,
    value: T,
    options: { ttlMs: number; tags: readonly string[]; now: number },
  ): void {
    const previous = this.entries.get(key);
    if (previous !== undefined) {
      this.unindex(key, previous.tags);
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldest = String(this.entries.keys().next().value);
      const evicted = this.entries.get(oldest) as CacheEntry<T>;
      this.entries.delete(oldest);
      this.unindex(oldest, evicted.tags);
    }
    this.entries.set(key, {
      expiresAt: options.now + options.ttlMs,
      tags: [...options.tags],
      value,
    });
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
    for (const tag of tags) {
      const keys = this.keysByTag.get(tag);
      if (keys !== undefined) {
        this.keysByTag.delete(tag);
        for (const key of keys) {
          const entry = this.entries.get(key) as CacheEntry<T>;
          this.entries.delete(key);
          this.unindex(key, entry.tags);
        }
      }
    }
  }

  public clear(): void {
    this.entries.clear();
    this.keysByTag.clear();
  }

  public get size(): number {
    return this.entries.size;
  }
}

export function cacheKeyFor(
  pattern: string,
  pathname: string,
  vary?: { request: Request; declaration: NormalizedPageCache },
): string {
  const base = `${pattern}\n${pathname}`;
  if (vary === undefined) {
    return base;
  }
  const { request, declaration } = vary;
  if (declaration.varyQuery.length === 0 && declaration.varyHeaders.length === 0) {
    return base;
  }
  const url = new URL(request.url),
    query = declaration.varyQuery.map((name) => [name, url.searchParams.getAll(name)]),
    headers = declaration.varyHeaders.map((name) => [name, request.headers.get(name)]);
  return `${base}\n${JSON.stringify([query, headers])}`;
}

export function requestMayUseCache(request: Request, declaration?: NormalizedPageCache): boolean {
  if (request.method !== "GET") {
    return false;
  }
  if (request.headers.get("authorization") !== null || request.headers.get("cookie") !== null) {
    return false;
  }
  if (new URL(request.url).search === "") {
    return true;
  }
  return declaration !== undefined && declaration.varyQuery.length > 0;
}

export interface CachedPage {
  title: string;
  meta: PageMeta | undefined;
  page: RenderedPage;
}

export interface PageCacheStore {
  get(key: string): Promise<CachedPage | undefined>;
  set(
    key: string,
    value: CachedPage,
    options: { ttlMs: number; tags: readonly string[] },
  ): Promise<void>;
  invalidateTags(tags: readonly string[]): Promise<void>;
}

export type PageCacheStoreDeclaration = PageCacheStore | ((env: unknown) => PageCacheStore);

export function createMemoryPageCacheStore(): PageCacheStore {
  const cache = new PageCache<CachedPage>();
  return {
    get: async (key: string): Promise<CachedPage | undefined> => cache.get(key, Date.now()),
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      cache.invalidateTags(tags);
    },
    set: async (
      key: string,
      value: CachedPage,
      options: { ttlMs: number; tags: readonly string[] },
    ): Promise<void> => {
      cache.set(key, value, { now: Date.now(), tags: options.tags, ttlMs: options.ttlMs });
    },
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
  return {
    get: async (key: string): Promise<CachedPage | undefined> => store.get(`${prefix}${key}`),
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      await store.invalidateTags(tags.map((tag) => `${prefix}${tag}`));
    },
    set: async (
      key: string,
      value: CachedPage,
      options: { ttlMs: number; tags: readonly string[] },
    ): Promise<void> => {
      await store.set(`${prefix}${key}`, value, {
        tags: options.tags.map((tag) => `${prefix}${tag}`),
        ttlMs: options.ttlMs,
      });
    },
  };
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
    if (typeof parsed !== "object" || parsed === null) {
      return undefined;
    }
    const candidate = parsed as Record<string, unknown>,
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
    return parsed as CachedPage;
  } catch {
    return undefined;
  }
}
