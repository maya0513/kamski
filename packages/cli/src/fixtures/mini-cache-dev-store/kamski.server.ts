import { defineServer } from "@kamski-js/frontend";
import { type CachedPage, type PageCacheStore } from "@kamski-js/stores";

interface DevStoreState {
  entries: Map<string, { tags: readonly string[]; value: unknown }>;
  setKeys: string[];
}

function state(): DevStoreState {
  const holder = globalThis as { kamskiDevCacheStore?: DevStoreState };
  holder.kamskiDevCacheStore ??= { entries: new Map(), setKeys: [] };
  return holder.kamskiDevCacheStore;
}

export interface AppCtx {
  greeting: string;
}

export function createCtx(): AppCtx {
  return { greeting: "hello" };
}

function pageCacheStore(): PageCacheStore {
  const backing = state();
  return {
    scope: "process",
    get: async (key: string) => backing.entries.get(key)?.value as CachedPage | undefined,
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      for (const [key, entry] of backing.entries) {
        if (entry.tags.some((tag) => tags.includes(tag))) {
          backing.entries.delete(key);
        }
      }
    },
    set: async (
      key: string,
      value: CachedPage,
      options: { ttlMs: number; tags: readonly string[] },
    ): Promise<void> => {
      backing.setKeys.push(key);
      backing.entries.set(key, { tags: options.tags, value });
    },
  };
}

export default defineServer<AppCtx>({ createCtx, pageCacheStore });
