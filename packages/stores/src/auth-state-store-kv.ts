import type { KvNamespaceLike } from "@kamski-js/core";
import type { AuthStateStore } from "./auth-state-store.ts";

export function createKvAuthStateStore<T>(
  kv: KvNamespaceLike,
  options: { prefix?: string } = {},
): AuthStateStore<T> {
  const prefix = options.prefix ?? "auth-state:";
  return {
    put: async (id, value, ttlSeconds): Promise<void> => {
      await kv.put(`${prefix}${id}`, JSON.stringify(value), {
        expirationTtl: Math.max(60, Math.ceil(ttlSeconds)),
      });
    },
    scope: "shared",
    take: async (id): Promise<T | null> => {
      const key = `${prefix}${id}`,
        stored = await kv.get(key);
      if (stored === null) {
        return null;
      }
      await kv.delete(key);
      try {
        return JSON.parse(stored) as T;
      } catch {
        return null;
      }
    },
  };
}
