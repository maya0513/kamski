import { isStoreScope } from "@kamski-js/core";
import { isRecord } from "@kamski-js/core/internal";
import type { PageCacheStore } from "./page-cache-store.ts";

export type PageCacheStoreDeclaration<Env = unknown> =
  | PageCacheStore
  | ((env: Env) => PageCacheStore);

const SHAPE =
  'page cache store (get/set/invalidateTags, declaring scope "process", "host", or "shared")';

function isPageCacheStore(value: unknown): value is PageCacheStore {
  return (
    isRecord(value) &&
    isStoreScope(value.scope) &&
    typeof value.get === "function" &&
    typeof value.set === "function" &&
    typeof value.invalidateTags === "function"
  );
}

export function assertPageCacheStoreDeclaration(declaration: unknown): void {
  if (typeof declaration === "function" || isPageCacheStore(declaration)) {
    return;
  }
  throw new Error(
    `kamski server file pageCacheStore must be a ${SHAPE} or a function returning one`,
  );
}

export function resolvePageCacheStore(declaration: unknown, env: unknown): PageCacheStore {
  if (typeof declaration !== "function") {
    assertPageCacheStoreDeclaration(declaration);
    return declaration as PageCacheStore;
  }
  const resolved = (declaration as (env: unknown) => unknown)(env);
  if (!isPageCacheStore(resolved)) {
    throw new Error(`kamski server file pageCacheStore must resolve to a ${SHAPE}`);
  }
  return resolved;
}

export function createPrefixedPageCacheStore(
  store: PageCacheStore,
  prefix: string,
): PageCacheStore {
  if (!isRecord(store) || !isStoreScope(store.scope)) {
    throw new Error(
      'createPrefixedPageCacheStore store must declare scope "process", "host", or "shared"',
    );
  }
  const prefixedTags = (tags: readonly string[]): string[] => tags.map((tag) => `${prefix}${tag}`);
  const prefixed: PageCacheStore = {
    get: async (key) => store.get(`${prefix}${key}`),
    invalidateTags: async (tags) => store.invalidateTags(prefixedTags(tags)),
    scope: store.scope,
    set: async (key, value, options) =>
      store.set(`${prefix}${key}`, value, {
        ...options,
        tags: prefixedTags(options.tags),
      }),
  };
  if (store.tagGenerations !== undefined) {
    prefixed.tagGenerations = async (tags): Promise<number[]> =>
      store.tagGenerations?.(prefixedTags(tags)) as Promise<number[]>;
  }
  return prefixed;
}
