import type { KvNamespaceLike } from "@kamski-js/core";
import {
  assertTagGenerations,
  MAX_TAG_GENERATIONS,
  TAG_GENERATION_EPOCH_SCALE,
  tagGenerationValue,
} from "./tag-generations.ts";
import {
  decodeCachedPageRow,
  validateCachedPage,
  type CachedPage,
  type PageCacheSetOptions,
  type PageCacheStore,
} from "./page-cache-store.ts";
import { createStoreValueCodec, type StoreEncryption } from "./store-encryption.ts";

export interface KvPageCacheStoreOptions {
  prefix?: string;
  encryption?: StoreEncryption | undefined;
}

export interface KvPageCachePruneResult {
  tagIndexesDeleted: number;
  tagIndexesRewritten: number;
  generationsDeleted: number;
}

const MIN_EXPIRATION_TTL_SECONDS = 60;

const GENERATION_EXPIRATION_TTL_SECONDS = 90 * 24 * 3600;

interface Envelope {
  value: CachedPage | string;
  expiresAt: number;
  tags: string[];
}

interface TagIndex {
  expiresAt: number;
  keys: string[];
  legacy: boolean;
}

function expirationTtlSeconds(expiresAt: number): number {
  return Math.max(MIN_EXPIRATION_TTL_SECONDS, Math.ceil((expiresAt - Date.now()) / 1000));
}

async function readCounter(kv: KvNamespaceLike, key: string): Promise<number> {
  const raw = await kv.get(key);
  if (raw === null) {
    return 0;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    await kv.delete(key);
    return 0;
  }
  return value;
}

async function readGeneration(kv: KvNamespaceLike, key: string, epoch: number): Promise<number> {
  const raw = await kv.get(key);
  if (raw === null) {
    return tagGenerationValue(epoch, 0);
  }
  const generation = Number(raw);
  if (!Number.isInteger(generation) || generation < 0) {
    await kv.delete(key);
    return tagGenerationValue(epoch, 0);
  }
  return Math.floor(generation / TAG_GENERATION_EPOCH_SCALE) === epoch
    ? generation
    : tagGenerationValue(epoch, 0);
}

async function readEnvelope(
  kv: KvNamespaceLike,
  entryKey: string,
  encrypted = false,
): Promise<Envelope | undefined> {
  const raw = await kv.get(entryKey);
  if (raw === null) {
    return undefined;
  }
  const envelope = parseEnvelope(raw, encrypted);
  if (envelope === undefined || envelope.expiresAt <= Date.now()) {
    await kv.delete(entryKey);
    return undefined;
  }
  return envelope;
}

async function readTagIndex(kv: KvNamespaceLike, tagKey: string): Promise<TagIndex | undefined> {
  const raw = await kv.get(tagKey);
  if (raw === null) {
    return undefined;
  }
  const parsed = parseTagIndex(raw);
  if (parsed === undefined) {
    await kv.delete(tagKey);
    return undefined;
  }
  return parsed;
}

async function writeTagIndex(kv: KvNamespaceLike, tagKey: string, index: TagIndex): Promise<void> {
  if (index.keys.length === 0) {
    await kv.delete(tagKey);
    return;
  }
  await kv.put(tagKey, JSON.stringify({ expiresAt: index.expiresAt, keys: index.keys }), {
    expirationTtl: expirationTtlSeconds(index.expiresAt),
  });
}

export function createKvPageCacheStore(
  kv: KvNamespaceLike,
  options?: KvPageCacheStoreOptions,
): PageCacheStore {
  const codec = createStoreValueCodec(options?.encryption, "page-cache");
  const prefix = options?.prefix ?? "page-cache:";
  const entryKey = (key: string): string => `${prefix}entry:${key}`;
  const tagKey = (tag: string): string => `${prefix}tag:${tag}`;
  const generationKey = (tag: string): string => `${prefix}generation:${tag}`;
  const epochKey = `${prefix}generation-epoch`;
  const countKey = `${prefix}generation-count`;

  return {
    scope: "shared",
    get: async (key: string): Promise<CachedPage | undefined> => {
      const envelope = await readEnvelope(kv, entryKey(key), codec.encrypted);
      if (envelope === undefined || !codec.encrypted) {
        return envelope?.value as CachedPage | undefined;
      }
      const decoded = await codec.decode(envelope.value as string, key),
        page = decodeCachedPageRow(decoded, Number.POSITIVE_INFINITY);
      if (page === undefined) {
        await kv.delete(entryKey(key));
      }
      return page;
    },
    invalidateTags: async (tags: readonly string[]): Promise<void> => {
      let epoch = await readCounter(kv, epochKey),
        tracked = await readCounter(kv, countKey);
      for (const tag of new Set(tags)) {
        const current = await readGeneration(kv, generationKey(tag), epoch),
          count = current - tagGenerationValue(epoch, 0);
        let next = current + 1;
        if (
          (count === 0 && tracked >= MAX_TAG_GENERATIONS) ||
          count + 1 >= TAG_GENERATION_EPOCH_SCALE
        ) {
          epoch += 1;
          tracked = 1;
          await kv.put(epochKey, String(epoch));
          await kv.put(countKey, String(tracked));
          next = tagGenerationValue(epoch, 1);
        } else if (count === 0) {
          tracked += 1;
          await kv.put(countKey, String(tracked));
          next = tagGenerationValue(epoch, 1);
        }
        await kv.put(generationKey(tag), String(next), {
          expirationTtl: GENERATION_EXPIRATION_TTL_SECONDS,
        });
      }
      for (const tag of tags) {
        const index = await readTagIndex(kv, tagKey(tag));
        for (const key of index?.keys ?? []) {
          const envelope = await readEnvelope(kv, entryKey(key), codec.encrypted);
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
        const epoch = await readCounter(kv, epochKey);
        for (const [index, tag] of setOptions.tags.entries()) {
          if ((await readGeneration(kv, generationKey(tag), epoch)) !== snapshot[index]) {
            return;
          }
        }
      }
      const previous = await readEnvelope(kv, entryKey(key), codec.encrypted);
      if (previous !== undefined) {
        for (const tag of previous.tags) {
          if (!setOptions.tags.includes(tag)) {
            const index = await readTagIndex(kv, tagKey(tag));
            if (index !== undefined) {
              await writeTagIndex(kv, tagKey(tag), {
                expiresAt: index.expiresAt,
                keys: index.keys.filter((candidate) => candidate !== key),
                legacy: false,
              });
            }
          }
        }
      }
      const envelope: Envelope = {
        expiresAt: Date.now() + setOptions.ttlMs,
        tags: [...setOptions.tags],
        value: codec.encrypted ? await codec.encode(JSON.stringify(value), key) : value,
      };
      await kv.put(entryKey(key), JSON.stringify(envelope), {
        expirationTtl: Math.max(MIN_EXPIRATION_TTL_SECONDS, Math.ceil(setOptions.ttlMs / 1000)),
      });
      for (const tag of setOptions.tags) {
        const index = await readTagIndex(kv, tagKey(tag)),
          keys = index?.keys ?? [],
          expiresAt = Math.max(index?.expiresAt ?? 0, envelope.expiresAt);
        if (!keys.includes(key) || expiresAt !== index?.expiresAt || index.legacy) {
          await writeTagIndex(kv, tagKey(tag), {
            expiresAt,
            keys: keys.includes(key) ? keys : [...keys, key],
            legacy: false,
          });
        }
      }
    },
    tagGenerations: async (tags: readonly string[]): Promise<number[]> => {
      const epoch = await readCounter(kv, epochKey),
        generations: number[] = [];
      for (const tag of tags) {
        generations.push(await readGeneration(kv, generationKey(tag), epoch));
      }
      return generations;
    },
  };
}

export async function pruneKvPageCacheStore(
  kv: KvNamespaceLike,
  options?: KvPageCacheStoreOptions,
): Promise<KvPageCachePruneResult> {
  const { list } = kv;
  if (list === undefined) {
    throw new Error(
      "pruning the kv page cache store requires a kv namespace with list(): pass the workers kv binding itself",
    );
  }
  const codec = createStoreValueCodec(options?.encryption, "page-cache");
  const prefix = options?.prefix ?? "page-cache:",
    result: KvPageCachePruneResult = {
      generationsDeleted: 0,
      tagIndexesDeleted: 0,
      tagIndexesRewritten: 0,
    };
  const context = { encrypted: codec.encrypted, kv, list, prefix, result };
  await pruneTagIndexes(context);
  await pruneGenerations(context);
  return result;
}

interface PruneContext {
  encrypted: boolean;
  kv: KvNamespaceLike;
  list: NonNullable<KvNamespaceLike["list"]>;
  prefix: string;
  result: KvPageCachePruneResult;
}

async function pruneTagIndexes(context: PruneContext): Promise<void> {
  const { kv, list, prefix, result } = context;
  const tagPrefix = `${prefix}tag:`;
  for (const name of await listKeys(list, tagPrefix)) {
    const tag = name.slice(tagPrefix.length),
      raw = await kv.get(name),
      index = raw === null ? undefined : parseTagIndex(raw);
    if (raw !== null && index === undefined) {
      await kv.delete(name);
      result.tagIndexesDeleted += 1;
    }
    const liveKeys: string[] = [];
    let expiresAt = 0;
    for (const key of index?.keys ?? []) {
      const envelope = await readEnvelope(kv, `${prefix}entry:${key}`, context.encrypted);
      if (envelope?.tags.includes(tag) === true) {
        liveKeys.push(key);
        expiresAt = Math.max(expiresAt, envelope.expiresAt);
      }
    }
    if (index !== undefined && liveKeys.length === 0) {
      await kv.delete(name);
      result.tagIndexesDeleted += 1;
    } else if (
      index !== undefined &&
      (index.legacy || liveKeys.length !== index.keys.length || expiresAt !== index.expiresAt)
    ) {
      await writeTagIndex(kv, name, { expiresAt, keys: liveKeys, legacy: false });
      result.tagIndexesRewritten += 1;
    }
  }
}

async function pruneGenerations(context: PruneContext): Promise<void> {
  const { kv, list, prefix, result } = context;
  const epoch = await readCounter(kv, `${prefix}generation-epoch`);
  for (const name of await listKeys(list, `${prefix}generation:`)) {
    const raw = await kv.get(name),
      generation = Number(raw);
    if (
      raw !== null &&
      (!Number.isInteger(generation) ||
        generation < 0 ||
        Math.floor(generation / TAG_GENERATION_EPOCH_SCALE) !== epoch)
    ) {
      await kv.delete(name);
      result.generationsDeleted += 1;
    }
  }
}

async function listKeys(
  list: NonNullable<KvNamespaceLike["list"]>,
  prefix: string,
  cursor?: string,
): Promise<string[]> {
  const page = await list({ cursor, prefix }),
    names = page.keys.map((key) => key.name);
  return page.list_complete || page.cursor === undefined
    ? names
    : [...names, ...(await listKeys(list, prefix, page.cursor))];
}

function parseJson(raw: string): unknown {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed;
  } catch {
    return undefined;
  }
}

function encryptedEnvelopeValue(value: CachedPage | string): string | undefined {
  return typeof value === "string" && value.startsWith("kamski-enc-v1.") ? value : undefined;
}

function parseEnvelope(raw: string, encrypted: boolean): Envelope | undefined {
  const parsed = parseJson(raw);
  if (typeof parsed !== "object" || parsed === null) {
    return undefined;
  }
  const envelope = parsed as Envelope,
    value = encrypted ? encryptedEnvelopeValue(envelope.value) : validateCachedPage(envelope.value);
  if (
    typeof envelope.expiresAt !== "number" ||
    !Array.isArray(envelope.tags) ||
    value === undefined
  ) {
    return undefined;
  }
  return { expiresAt: envelope.expiresAt, tags: envelope.tags, value };
}

function parseTagIndex(raw: string): TagIndex | undefined {
  const parsed = parseJson(raw);
  if (Array.isArray(parsed)) {
    return parsed.some((item) => typeof item !== "string")
      ? undefined
      : {
          expiresAt: Date.now() + GENERATION_EXPIRATION_TTL_SECONDS * 1000,
          keys: parsed as string[],
          legacy: true,
        };
  }
  if (typeof parsed !== "object" || parsed === null) {
    return undefined;
  }
  const index = parsed as { expiresAt?: unknown; keys?: unknown };
  if (
    typeof index.expiresAt !== "number" ||
    !Number.isFinite(index.expiresAt) ||
    !Array.isArray(index.keys) ||
    index.keys.some((item) => typeof item !== "string")
  ) {
    return undefined;
  }
  return { expiresAt: index.expiresAt, keys: index.keys as string[], legacy: false };
}
