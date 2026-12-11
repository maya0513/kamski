import type { PageMeta } from "./manifest.ts";
import type { RenderedPage } from "../render/render.ts";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  tags: readonly string[];
}

export class PageCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();

  public get(key: string, now: number): T | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return undefined;
    }
    if (entry.expiresAt <= now) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  public set(
    key: string,
    value: T,
    options: { ttlMs: number; tags: readonly string[]; now: number },
  ): void {
    this.entries.set(key, { expiresAt: options.now + options.ttlMs, tags: options.tags, value });
  }

  public invalidateTags(tags: readonly string[]): void {
    const wanted = new Set(tags);
    for (const [key, entry] of this.entries) {
      if (entry.tags.some((tag) => wanted.has(tag))) {
        this.entries.delete(key);
      }
    }
  }

  public clear(): void {
    this.entries.clear();
  }

  public get size(): number {
    return this.entries.size;
  }
}

export function cacheKeyFor(pattern: string, pathname: string): string {
  return `${pattern}\n${pathname}`;
}

export function requestMayUseCache(request: Request): boolean {
  return request.headers.get("authorization") === null && request.headers.get("cookie") === null;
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
      await store.invalidateTags(tags);
    },
    set: async (
      key: string,
      value: CachedPage,
      options: { ttlMs: number; tags: readonly string[] },
    ): Promise<void> => {
      await store.set(`${prefix}${key}`, value, options);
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
    return JSON.parse(value) as CachedPage;
  } catch {
    return undefined;
  }
}
