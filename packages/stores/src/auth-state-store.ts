import { defineDeferred, type Deferred, type StoreScope } from "@kamski-js/core";
import { assertResolvedStoreScope, declaredStoreScope } from "@kamski-js/core/internal";
import { assertStoreShape, cloneStoreValue } from "./session-store.ts";

export interface AuthStateStore<T> {
  readonly scope: StoreScope;
  put(id: string, value: T, ttlSeconds: number): Promise<void>;
  take(id: string): Promise<T | null>;
}

export function assertAuthStateStore<T>(value: unknown, where: string): AuthStateStore<T> {
  assertStoreShape(
    value,
    `${where} must be an auth state store with put and take, declaring scope "process", "host", or "shared"`,
    ["put", "take"],
  );
  return value as AuthStateStore<T>;
}

export function createMemoryAuthStateStore<T>(
  options: { maxEntries?: number } = {},
): AuthStateStore<T> {
  const maxEntries = options.maxEntries ?? 10_000;
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new Error("auth state store maxEntries must be a positive integer");
  }
  const entries = new Map<string, { expiresAt: number; value: T }>();
  return {
    put: async (id, value, ttlSeconds): Promise<void> => {
      const now = Date.now();
      for (const [entryId, entry] of entries) {
        if (entry.expiresAt <= now) {
          entries.delete(entryId);
        }
      }
      entries.delete(id);
      entries.set(id, {
        expiresAt: now + ttlSeconds * 1000,
        value: cloneStoreValue(value),
      });
      while (entries.size > maxEntries) {
        entries.delete(entries.keys().next().value as string);
      }
    },
    scope: "process",
    take: async (id): Promise<T | null> => {
      const entry = entries.get(id);
      entries.delete(id);
      if (entry === undefined || entry.expiresAt <= Date.now()) {
        return null;
      }
      return cloneStoreValue(entry.value);
    },
  };
}

export interface DeferredAuthStateStore<T> {
  bind(env: unknown, options?: { production?: boolean }): void;
  store: AuthStateStore<T>;
}

export function defineDeferredAuthStateStore<T>(
  init: (env: unknown) => AuthStateStore<T>,
  options: { scope: StoreScope },
): DeferredAuthStateStore<T> {
  const scope = declaredStoreScope(options, "defineDeferredAuthStateStore");
  const deferred: Deferred<AuthStateStore<T>> = defineDeferred((env) => {
    const resolved = init(env);
    assertResolvedStoreScope("defineDeferredAuthStateStore", scope, resolved);
    return resolved;
  });
  return {
    bind: (env, bindOptions): void => {
      deferred.bind(env, bindOptions);
    },
    store: {
      put: async (id, value, ttlSeconds) => deferred.get().put(id, value, ttlSeconds),
      scope,
      take: async (id) => deferred.get().take(id),
    },
  };
}
