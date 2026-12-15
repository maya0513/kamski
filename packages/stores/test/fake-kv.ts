import type { KvNamespaceLike } from "@kamski-js/core";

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
      list: async (options?: { prefix?: string; limit?: number; cursor?: string | undefined }) => {
        await Promise.resolve();
        const names = [...entries.keys()]
            .filter((name) => name.startsWith(options?.prefix ?? ""))
            .toSorted(),
          start = options?.cursor === undefined ? 0 : Number(options.cursor),
          limit = options?.limit ?? names.length,
          page = names.slice(start, start + limit),
          complete = start + page.length >= names.length;
        return {
          cursor: complete ? undefined : String(start + page.length),
          keys: page.map((name) => ({ name })),
          list_complete: complete,
        };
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
