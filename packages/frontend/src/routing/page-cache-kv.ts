import {
  assertTagGenerations,
  validateCachedPage,
  type CachedPage,
  type PageCacheSetOptions,
  type PageCacheStore,
} from "./page-cache.ts";

export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface KvPageCacheStoreOptions {
  prefix?: string;
}

const MIN_EXPIRATION_TTL_SECONDS = 60;

interface Envelope {
  value: CachedPage;
  expiresAt: number;
  tags: string[];
}

export function createKvPageCacheStore(
  kv: KvNamespaceLike,
  options?: KvPageCacheStoreOptions,
): PageCacheStore {
  const prefix = options?.prefix ?? "page-cache:";
  const entryKey = (key: string): string => `${prefix}entry:${key}`;
  const tagKey = (tag: string): string => `${prefix}tag:${tag}`;
  const generationKey = (tag: string): string => `${prefix}generation:${tag}`;

  const readGeneration = async (tag: string): Promise<number> => {
    const raw = await kv.get(generationKey(tag));
    if (raw === null) {
      return 0;
    }
    const generation = Number(raw);
    if (!Number.isInteger(generation) || generation < 0) {
      await kv.delete(generationKey(tag));
      return 0;
    }
    return generation;
  };

  const readEnvelope = async (key: string): Promise<Envelope | undefined> => {
    const raw = await kv.get(entryKey(key));
    if (raw === null) {
      return undefined;
    }
    const envelope = parseEnvelope(raw);
    if (envelope === undefined || envelope.expiresAt <= Date.now()) {
      await kv.delete(entryKey(key));
      return undefined;
    }
    return envelope;
  };

  const readTagIndex = async (tag: string): Promise<string[]> => {
    const raw = await kv.get(tagKey(tag));
    if (raw === null) {
      return [];
    }
    const parsed = parseTagIndex(raw);
    if (parsed === undefined) {
      await kv.delete(tagKey(tag));
      return [];
    }
    return parsed;
  };

  const writeTagIndex = async (tag: string, keys: string[]): Promise<void> => {
    if (keys.length === 0) {
      await kv.delete(tagKey(tag));
      return;
    }
    await kv.put(tagKey(tag), JSON.stringify(keys));
  };

  return {
    get: async (key: string): Promise<CachedPage | undefined> => {
      const envelope = await readEnvelope(key);
      return envelope?.value;
    },
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      for (const tag of new Set(tags)) {
        await kv.put(generationKey(tag), String((await readGeneration(tag)) + 1));
      }
      for (const tag of tags) {
        const keys = await readTagIndex(tag);
        for (const key of keys) {
          const envelope = await readEnvelope(key);
          if (envelope?.tags.includes(tag) === true) {
            await kv.delete(entryKey(key));
          }
        }
        await kv.delete(tagKey(tag));
      }
    },
    set: async (key: string, value: CachedPage, setOptions: PageCacheSetOptions): Promise<void> => {
      assertTagGenerations(setOptions.tags, setOptions.tagGenerations);
      const snapshot = setOptions.tagGenerations;
      if (snapshot !== undefined) {
        for (const [index, tag] of setOptions.tags.entries()) {
          if ((await readGeneration(tag)) !== snapshot[index]) {
            return;
          }
        }
      }
      const previous = await readEnvelope(key);
      if (previous !== undefined) {
        for (const tag of previous.tags) {
          if (!setOptions.tags.includes(tag)) {
            const keys = await readTagIndex(tag);
            await writeTagIndex(
              tag,
              keys.filter((candidate) => candidate !== key),
            );
          }
        }
      }
      const envelope: Envelope = {
        expiresAt: Date.now() + setOptions.ttlMs,
        tags: [...setOptions.tags],
        value,
      };
      await kv.put(entryKey(key), JSON.stringify(envelope), {
        expirationTtl: Math.max(MIN_EXPIRATION_TTL_SECONDS, Math.ceil(setOptions.ttlMs / 1000)),
      });
      for (const tag of setOptions.tags) {
        const keys = await readTagIndex(tag);
        if (!keys.includes(key)) {
          await writeTagIndex(tag, [...keys, key]);
        }
      }
    },
    tagGenerations: async (tags: readonly string[]): Promise<number[]> => {
      const generations: number[] = [];
      for (const tag of tags) {
        generations.push(await readGeneration(tag));
      }
      return generations;
    },
  };
}

function parseJson(raw: string): unknown {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed;
  } catch {
    return undefined;
  }
}

function parseEnvelope(raw: string): Envelope | undefined {
  const parsed = parseJson(raw);
  if (typeof parsed !== "object" || parsed === null) {
    return undefined;
  }
  const envelope = parsed as Envelope,
    value = validateCachedPage(envelope.value);
  if (
    typeof envelope.expiresAt !== "number" ||
    !Array.isArray(envelope.tags) ||
    value === undefined
  ) {
    return undefined;
  }
  return { expiresAt: envelope.expiresAt, tags: envelope.tags, value };
}

function parseTagIndex(raw: string): string[] | undefined {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
    return undefined;
  }
  return parsed as string[];
}
