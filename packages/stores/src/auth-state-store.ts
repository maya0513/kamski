import { defineDeferred } from "@kamski-js/core";
import { assertPositiveInteger } from "@kamski-js/core/internal";

export interface AuthStateStore<T> {
  put(id: string, value: T, ttlSeconds: number): Promise<void>;
  take(id: string): Promise<T | null>;
}

export function createMemoryAuthStateStore<T>(
  options: { maxEntries?: number } = {},
): AuthStateStore<T> {
  const maxEntries = options.maxEntries ?? 10_000;
  assertPositiveInteger("auth state store maxEntries", maxEntries);
  const entries = new Map<string, { expiresAt: number; value: T }>();
  return {
    put: async (id, value, ttlSeconds): Promise<void> => {
      const now = Date.now();
      for (const [key, entry] of entries) {
        if (entry.expiresAt <= now) {
          entries.delete(key);
        }
      }
      entries.delete(id);
      while (entries.size >= maxEntries) {
        entries.delete(String(entries.keys().next().value));
      }
      entries.set(id, { expiresAt: now + ttlSeconds * 1000, value });
    },
    take: async (id): Promise<T | null> => {
      const entry = entries.get(id);
      entries.delete(id);
      if (entry === undefined || entry.expiresAt <= Date.now()) {
        return null;
      }
      return entry.value;
    },
  };
}

export interface DeferredAuthStateStore<T> {
  bind(env: unknown): void;
  store: AuthStateStore<T>;
}

export function defineDeferredAuthStateStore<T>(
  init: (env: unknown) => AuthStateStore<T>,
): DeferredAuthStateStore<T> {
  const deferred = defineDeferred(init);
  return {
    bind: (env: unknown): void => {
      deferred.bind(env);
    },
    store: {
      put: async (id, value, ttlSeconds): Promise<void> => {
        await deferred.get().put(id, value, ttlSeconds);
      },
      take: async (id): Promise<T | null> => deferred.get().take(id),
    },
  };
}
