import type { KvNamespaceLike } from "@kamski-js/core";
import {
  decodeEntryValue,
  parseEntryEnvelope,
  parseTagIndex,
  ttlSecondsFor,
  type KvPageCacheStoreOptions,
} from "./page-cache-store-kv.ts";
import { createStoreValueCodec, type StoreValueCodec } from "./store-encryption.ts";
import { TAG_GENERATION_EPOCH_SCALE } from "./tag-generations.ts";

export interface PruneKvPageCacheResult {
  generationsDeleted: number;
  tagIndexesDeleted: number;
  tagIndexesRewritten: number;
}

async function listAllKeys(kv: KvNamespaceLike, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const result = await (kv.list as NonNullable<KvNamespaceLike["list"]>)(
      cursor === undefined ? { prefix } : { cursor, prefix },
    );
    keys.push(...result.keys.map(({ name }) => name));
    if (result.list_complete || result.cursor === undefined) {
      return keys;
    }
    ({ cursor } = result);
  }
}

async function pruneKvTagIndex(
  kv: KvNamespaceLike,
  prefix: string,
  codec: StoreValueCodec,
  name: string,
  now: number,
  result: PruneKvPageCacheResult,
): Promise<void> {
  const tag = name.slice(prefix.length + "tag:".length),
    raw = await kv.get(name);
  if (raw === null) {
    return;
  }
  const index = parseTagIndex(raw, now);
  if (index === undefined) {
    await kv.delete(name);
    result.tagIndexesDeleted += 1;
    return;
  }
  const live: { expiresAt: number; key: string }[] = [];
  for (const key of index.keys) {
    const envelope = parseEntryEnvelope(await kv.get(`${prefix}entry:${key}`));
    if (
      envelope !== undefined &&
      envelope.tags.includes(tag) &&
      (await decodeEntryValue(codec, envelope, key)) !== undefined
    ) {
      live.push({ expiresAt: envelope.expiresAt, key });
    }
  }
  if (live.length === 0) {
    await kv.delete(name);
    result.tagIndexesDeleted += 1;
    return;
  }
  const expiresAt = Math.max(...live.map(({ expiresAt: expiry }) => expiry)),
    keys = live.map(({ key }) => key);
  if (
    index.legacy ||
    expiresAt !== index.expiresAt ||
    keys.length !== index.keys.length ||
    keys.some((key, position) => key !== index.keys[position])
  ) {
    await kv.put(name, JSON.stringify({ expiresAt, keys }), {
      expirationTtl: ttlSecondsFor(expiresAt, now),
    });
    result.tagIndexesRewritten += 1;
  }
}

export async function pruneKvPageCacheStore(
  kv: KvNamespaceLike,
  options: KvPageCacheStoreOptions = {},
): Promise<PruneKvPageCacheResult> {
  if (typeof kv.list !== "function") {
    throw new TypeError("pruning the kv page cache store requires a kv namespace with list()");
  }
  const prefix = options.prefix ?? "page-cache:",
    codec = createStoreValueCodec(options.encryption, "page-cache"),
    now = Date.now(),
    result: PruneKvPageCacheResult = {
      generationsDeleted: 0,
      tagIndexesDeleted: 0,
      tagIndexesRewritten: 0,
    };
  for (const name of await listAllKeys(kv, `${prefix}tag:`)) {
    await pruneKvTagIndex(kv, prefix, codec, name, now, result);
  }
  const epochRaw = await kv.get(`${prefix}generation-epoch`),
    epoch =
      epochRaw !== null && Number.isInteger(Number(epochRaw)) && Number(epochRaw) >= 0
        ? Number(epochRaw)
        : 0,
    base = epoch * TAG_GENERATION_EPOCH_SCALE;
  for (const name of await listAllKeys(kv, `${prefix}generation:`)) {
    const raw = await kv.get(name);
    if (raw !== null) {
      const value = Number(raw);
      if (
        !Number.isInteger(value) ||
        value < base ||
        value >= base + TAG_GENERATION_EPOCH_SCALE ||
        String(value) !== raw
      ) {
        await kv.delete(name);
        result.generationsDeleted += 1;
      }
    }
  }
  return result;
}
