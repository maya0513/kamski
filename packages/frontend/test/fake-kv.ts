import type { KvNamespaceLike } from "../src/routing/page-cache-kv.ts";

export interface FakeKv {
  kv: KvNamespaceLike;
  entries: Map<string, { value: string; expirationTtl: number | undefined }>;
}

export function fakeKv(): FakeKv {
  const entries = new Map<string, { value: string; expirationTtl: number | undefined }>();
  return {
    entries,
    kv: {
      delete: async (key: string): Promise<void> => {
        await Promise.resolve();
        entries.delete(key);
      },
      get: async (key: string): Promise<string | null> => {
        await Promise.resolve();
        return entries.get(key)?.value ?? null;
      },
      put: async (
        key: string,
        value: string,
        options?: { expirationTtl?: number },
      ): Promise<void> => {
        await Promise.resolve();
        if (options?.expirationTtl !== undefined && options.expirationTtl < 60) {
          throw new Error("expirationTtl must be at least 60 seconds");
        }
        entries.set(key, { expirationTtl: options?.expirationTtl, value });
      },
    },
  };
}
