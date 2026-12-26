import type { KvNamespaceLike } from "@kamski-js/core";
import type { AuthStateStore } from "./auth-state-store.ts";

export function createKvAuthStateStore<T>(
  kv: KvNamespaceLike,
  options: { prefix?: string } = {},
): AuthStateStore<T> {
  const prefix = options.prefix ?? "auth-state:";
  return {
    scope: "shared",
    put: async (id, value, ttlSeconds): Promise<void> => {
      await kv.put(`${prefix}${id}`, JSON.stringify(value), {
        expirationTtl: Math.max(60, ttlSeconds),
      });
    },
    take: async (id): Promise<T | null> => {
      const raw = await kv.get(`${prefix}${id}`);
      if (raw === null) {
        return null;
      }
      await kv.delete(`${prefix}${id}`);
      try {
        return JSON.parse(raw) as T;
      } catch {
        return null;
      }
    },
  };
}
