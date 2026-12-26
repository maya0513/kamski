import { assertStoreScope, isStoreScope } from "@kamski-js/core/internal";
import type { CachedPage, PageCacheSetOptions, PageCacheStore } from "./page-cache-store.ts";

export type PageCacheStoreDeclaration = PageCacheStore | ((env: unknown) => PageCacheStore);

function isPageCacheStore(value: unknown): value is PageCacheStore {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.get === "function" &&
    typeof candidate.set === "function" &&
    typeof candidate.invalidateTags === "function" &&
    isStoreScope(candidate.scope)
  );
}

export function assertPageCacheStoreDeclaration(declaration: unknown): void {
  if (typeof declaration === "function" || isPageCacheStore(declaration)) {
    return;
  }
  throw new TypeError(
    'kamski server file pageCacheStore must be a page cache store (get/set/invalidateTags, declaring scope "process", "host", or "shared") or a function returning one',
  );
}

export function resolvePageCacheStore(declaration: unknown, env: unknown): PageCacheStore {
  assertPageCacheStoreDeclaration(declaration);
  const store =
    typeof declaration === "function"
      ? (declaration as (env: unknown) => unknown)(env)
      : declaration;
  if (!isPageCacheStore(store)) {
    throw new TypeError(
      'kamski server file pageCacheStore must resolve to a page cache store (get/set/invalidateTags, declaring scope "process", "host", or "shared")',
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
    scope: assertStoreScope(store.scope, "createPrefixedPageCacheStore store"),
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
