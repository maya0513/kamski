import { defineDeferred, type StoreScope } from "@kamski-js/core";
import {
  assertPositiveInteger,
  assertResolvedStoreScope,
  declaredStoreScope,
  isRecord,
  isStoreScope,
} from "@kamski-js/core/internal";

export interface AuthStateStore<T> {
  readonly scope: StoreScope;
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
    scope: "process",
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
  options: { scope: StoreScope },
): DeferredAuthStateStore<T> {
  const scope = declaredStoreScope(options, "defineDeferredAuthStateStore");
  const deferred = defineDeferred((env) => {
    const resolved = init(env);
    assertResolvedStoreScope("defineDeferredAuthStateStore", scope, resolved);
    return resolved;
  });
  return {
    bind: (env: unknown): void => {
      deferred.bind(env);
    },
    store: {
      scope,
      put: async (id, value, ttlSeconds): Promise<void> => {
        await deferred.get().put(id, value, ttlSeconds);
      },
      take: async (id): Promise<T | null> => deferred.get().take(id),
    },
  };
}

export function assertAuthStateStore<T>(value: unknown, subject: string): AuthStateStore<T> {
  if (
    !isRecord(value) ||
    typeof value.put !== "function" ||
    typeof value.take !== "function" ||
    !isStoreScope(value.scope)
  ) {
    throw new TypeError(
      `${subject} must be an auth state store with put and take, declaring scope "process", "host", or "shared" naming how widely its state is shared`,
    );
  }
  return value as unknown as AuthStateStore<T>;
}
