import type { KvNamespaceLike } from "@kamski-js/core";
import { isRecord } from "@kamski-js/core/internal";
import {
  assertPageCacheSetOptions,
  validateCachedPage,
  type CachedPage,
  type PageCacheStore,
} from "./page-cache-store.ts";
import {
  createStoreValueCodec,
  type StoreEncryptionDeclaration,
  type StoreValueCodec,
} from "./store-encryption.ts";
import { MAX_TAG_GENERATIONS, TAG_GENERATION_EPOCH_SCALE } from "./tag-generations.ts";

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

interface EntryEnvelope {
  expiresAt: number;
  tags: string[];
  value: unknown;
}

interface TagIndex {
  expiresAt: number;
  keys: string[];
  legacy: boolean;
}

export function ttlSecondsFor(expiresAt: number, now: number): number {
  return Math.max(60, Math.ceil((expiresAt - now) / 1000));
}

export function parseEntryEnvelope(raw: string | null): EntryEnvelope | undefined {
  if (raw === null) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      typeof parsed.expiresAt !== "number" ||
      !Array.isArray(parsed.tags) ||
      parsed.tags.some((tag) => typeof tag !== "string") ||
      !("value" in parsed)
    ) {
      return undefined;
    }
    return {
      expiresAt: parsed.expiresAt,
      tags: parsed.tags as string[],
      value: parsed.value,
    };
  } catch {
    return undefined;
  }
}

export function parseTagIndex(raw: string, now: number): TagIndex | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.every((key) => typeof key === "string")
        ? { expiresAt: now + NINETY_DAYS_MS, keys: parsed, legacy: true }
        : undefined;
    }
    if (
      isRecord(parsed) &&
      typeof parsed.expiresAt === "number" &&
      Array.isArray(parsed.keys) &&
      parsed.keys.every((key) => typeof key === "string")
    ) {
      return {
        expiresAt: parsed.expiresAt,
        keys: parsed.keys,
        legacy: false,
      };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function parseTagIndexOrEmpty(raw: string, now: number, key: string): TagIndex {
  return parseTagIndex(raw, now) ?? { expiresAt: now, keys: [key], legacy: false };
}

export async function decodeEntryValue(
  codec: StoreValueCodec,
  envelope: EntryEnvelope,
  key: string,
): Promise<CachedPage | undefined> {
  if (envelope.expiresAt <= Date.now()) {
    return undefined;
  }
  if (codec.encrypted) {
    if (typeof envelope.value !== "string") {
      return undefined;
    }
    const decoded = await codec.decode(envelope.value, key);
    if (decoded === undefined) {
      return undefined;
    }
    try {
      return validateCachedPage(JSON.parse(decoded));
    } catch {
      return undefined;
    }
  }
  return validateCachedPage(envelope.value);
}

export interface KvPageCacheStoreOptions {
  encryption?: StoreEncryptionDeclaration;
  prefix?: string;
}

async function readKvCounter(kv: KvNamespaceLike, key: string, cleanup: boolean): Promise<number> {
  const raw = await kv.get(key);
  if (raw === null) {
    return 0;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || String(value) !== raw) {
    if (cleanup) {
      await kv.delete(key);
    }
    return 0;
  }
  return value;
}

async function kvGenerationsOf(
  kv: KvNamespaceLike,
  prefix: string,
  tags: readonly string[],
): Promise<number[]> {
  const epoch = await readKvCounter(kv, `${prefix}generation-epoch`, true),
    base = epoch * TAG_GENERATION_EPOCH_SCALE,
    generations: number[] = [];
  for (const tag of tags) {
    const raw = await kv.get(`${prefix}generation:${tag}`);
    if (raw === null) {
      generations.push(base);
    } else {
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 0 || String(value) !== raw) {
        await kv.delete(`${prefix}generation:${tag}`);
        generations.push(base);
      } else {
        generations.push(value >= base && value < base + TAG_GENERATION_EPOCH_SCALE ? value : base);
      }
    }
  }
  return generations;
}

async function bumpKvGeneration(kv: KvNamespaceLike, prefix: string, tag: string): Promise<void> {
  const epoch = await readKvCounter(kv, `${prefix}generation-epoch`, false),
    count = await readKvCounter(kv, `${prefix}generation-count`, false),
    base = epoch * TAG_GENERATION_EPOCH_SCALE,
    raw = await kv.get(`${prefix}generation:${tag}`),
    stored = raw === null ? base : Number(raw),
    current =
      Number.isInteger(stored) && stored >= base && stored < base + TAG_GENERATION_EPOCH_SCALE
        ? stored
        : base;
  if (
    current - base + 1 >= TAG_GENERATION_EPOCH_SCALE ||
    (current === base && count >= MAX_TAG_GENERATIONS)
  ) {
    const nextEpoch = epoch + 1;
    await kv.put(`${prefix}generation-epoch`, String(nextEpoch));
    await kv.put(`${prefix}generation-count`, "1");
    await kv.put(`${prefix}generation:${tag}`, String(nextEpoch * TAG_GENERATION_EPOCH_SCALE + 1), {
      expirationTtl: NINETY_DAYS_MS / 1000,
    });
  } else {
    await kv.put(`${prefix}generation-count`, String(current === base ? count + 1 : count));
    await kv.put(`${prefix}generation:${tag}`, String(current + 1), {
      expirationTtl: NINETY_DAYS_MS / 1000,
    });
  }
}

async function writeKvTagIndex(
  kv: KvNamespaceLike,
  prefix: string,
  tag: string,
  index: TagIndex,
  now: number,
): Promise<void> {
  await kv.put(
    `${prefix}tag:${tag}`,
    JSON.stringify({ expiresAt: index.expiresAt, keys: index.keys }),
    { expirationTtl: ttlSecondsFor(index.expiresAt, now) },
  );
}

async function removeFromKvTagIndex(
  kv: KvNamespaceLike,
  prefix: string,
  key: string,
  tag: string,
  now: number,
): Promise<void> {
  const raw = await kv.get(`${prefix}tag:${tag}`);
  if (raw !== null) {
    const index = parseTagIndexOrEmpty(raw, now, key),
      keys = index.keys.filter((candidate) => candidate !== key);
    const action =
      keys.length === 0
        ? kv.delete(`${prefix}tag:${tag}`)
        : writeKvTagIndex(kv, prefix, tag, { ...index, keys }, now);
    await action;
  }
}

async function addToKvTagIndex(
  kv: KvNamespaceLike,
  prefix: string,
  key: string,
  tag: string,
  expiresAt: number,
  now: number,
): Promise<void> {
  const raw = await kv.get(`${prefix}tag:${tag}`),
    index =
      raw === null ? { expiresAt, keys: [], legacy: false } : parseTagIndexOrEmpty(raw, now, key),
    keys = index.keys.includes(key) ? index.keys : [...index.keys, key],
    nextExpiresAt = Math.max(index.expiresAt, expiresAt),
    unchanged =
      !index.legacy &&
      keys.length === index.keys.length &&
      nextExpiresAt === index.expiresAt &&
      raw !== null;
  if (!unchanged) {
    await writeKvTagIndex(kv, prefix, tag, { expiresAt: nextExpiresAt, keys, legacy: false }, now);
  }
}

async function invalidateKvTag(
  kv: KvNamespaceLike,
  prefix: string,
  tag: string,
  now: number,
): Promise<void> {
  const raw = await kv.get(`${prefix}tag:${tag}`);
  if (raw !== null) {
    const index = parseTagIndex(raw, now);
    if (index === undefined) {
      await kv.delete(`${prefix}tag:${tag}`);
    } else {
      for (const key of index.keys) {
        const envelope = parseEntryEnvelope(await kv.get(`${prefix}entry:${key}`));
        if (envelope?.tags.includes(tag) === true) {
          await kv.delete(`${prefix}entry:${key}`);
        }
      }
    }
  }
  await kv.delete(`${prefix}tag:${tag}`);
  await bumpKvGeneration(kv, prefix, tag);
}

export function createKvPageCacheStore(
  kv: KvNamespaceLike,
  options: KvPageCacheStoreOptions = {},
): PageCacheStore {
  const prefix = options.prefix ?? "page-cache:",
    codec = createStoreValueCodec(options.encryption, "page-cache");
  return {
    get: async (key): Promise<CachedPage | undefined> => {
      const raw = await kv.get(`${prefix}entry:${key}`);
      if (raw === null) {
        return undefined;
      }
      const envelope = parseEntryEnvelope(raw),
        page = envelope === undefined ? undefined : await decodeEntryValue(codec, envelope, key);
      if (page === undefined) {
        await kv.delete(`${prefix}entry:${key}`);
      }
      return page;
    },
    invalidateTags: async (tags): Promise<void> => {
      const now = Date.now();
      for (const tag of new Set(tags)) {
        await invalidateKvTag(kv, prefix, tag, now);
      }
    },
    scope: "shared",
    set: async (key, value, setOptions): Promise<void> => {
      assertPageCacheSetOptions(setOptions);
      if (setOptions.tagGenerations !== undefined) {
        const current = await kvGenerationsOf(kv, prefix, setOptions.tags);
        if (
          current.some((generation, index) => generation !== setOptions.tagGenerations?.[index])
        ) {
          return;
        }
      }
      const now = Date.now(),
        expiresAt = now + setOptions.ttlMs,
        tags = [...new Set(setOptions.tags)],
        oldEnvelope = parseEntryEnvelope(await kv.get(`${prefix}entry:${key}`)),
        oldTags = oldEnvelope?.tags ?? [],
        stored = codec.encrypted ? await codec.encode(JSON.stringify(value), key) : value;
      await kv.put(`${prefix}entry:${key}`, JSON.stringify({ expiresAt, tags, value: stored }), {
        expirationTtl: ttlSecondsFor(expiresAt, now),
      });
      for (const tag of oldTags) {
        if (!tags.includes(tag)) {
          await removeFromKvTagIndex(kv, prefix, key, tag, now);
        }
      }
      for (const tag of tags) {
        await addToKvTagIndex(kv, prefix, key, tag, expiresAt, now);
      }
    },
    tagGenerations: async (tags): Promise<number[]> => kvGenerationsOf(kv, prefix, tags),
  };
}

export { pruneKvPageCacheStore, type PruneKvPageCacheResult } from "./page-cache-store-kv-prune.ts";
