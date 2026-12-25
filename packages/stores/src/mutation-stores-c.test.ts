import { describe, expect, it } from "vite-plus/test";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";
import { fakeKv } from "./fake-kv.test-helpers.ts";
import { cachedPage } from "./page-cache.test-contract.ts";
import { createKvPageCacheStore, pruneKvPageCacheStore } from "./page-cache-store-kv.ts";
import { createStoreValueCodec } from "./store-encryption.ts";
import { TAG_GENERATION_EPOCH_SCALE } from "./tag-generations.ts";

const key = "k".repeat(32);

const encodeBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

function seedEntry(
  entries: Map<string, { expirationTtl: number | undefined; value: string }>,
  name: string,
  tags: string[],
): void {
  entries.set(`page-cache:entry:${name}`, {
    expirationTtl: undefined,
    value: JSON.stringify({ expiresAt: Date.now() + 60_000, tags, value: cachedPage(name) }),
  });
}

describe("kv page cache generations", () => {
  it("increments an existing generation instead of restarting it", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    entries.set("page-cache:generation:numbers", { expirationTtl: undefined, value: "5" });
    entries.set("page-cache:generation-count", { expirationTtl: undefined, value: "4096" });
    await store.invalidateTags(["numbers"]);
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([6]);
  });

  it("reads the stored epoch", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    entries.set("page-cache:generation-epoch", { expirationTtl: undefined, value: "1" });
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([
      TAG_GENERATION_EPOCH_SCALE,
    ]);
  });

  it("waits for the generation count write", async () => {
    const { kv } = fakeKv(),
      gate = Promise.withResolvers<undefined>(),
      gated = {
        ...kv,
        put: async (
          name: string,
          value: string,
          options?: { expirationTtl?: number },
        ): Promise<void> => {
          if (name === "page-cache:generation-count") {
            await gate.promise;
          }
          await kv.put(name, value, options);
        },
      },
      store = createKvPageCacheStore(gated);
    const pending = store.invalidateTags(["numbers"]);
    await expectPending(pending);
    gate.resolve(undefined);
    await pending;
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([1]);
  });

  it("waits for the count write on an epoch reset", async () => {
    const { entries, kv } = fakeKv(),
      gate = Promise.withResolvers<undefined>(),
      gated = {
        ...kv,
        put: async (
          name: string,
          value: string,
          options?: { expirationTtl?: number },
        ): Promise<void> => {
          if (name === "page-cache:generation-count") {
            await gate.promise;
          }
          await kv.put(name, value, options);
        },
      },
      store = createKvPageCacheStore(gated);
    entries.set("page-cache:generation:numbers", {
      expirationTtl: undefined,
      value: String(TAG_GENERATION_EPOCH_SCALE - 1),
    });
    const pending = store.invalidateTags(["numbers"]);
    await expectPending(pending);
    gate.resolve(undefined);
    await pending;
    await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([
      TAG_GENERATION_EPOCH_SCALE + 1,
    ]);
  });
});

describe("kv page cache entries", () => {
  it("keeps an encrypted entry after reading it", async () => {
    const { kv } = fakeKv(),
      store = createKvPageCacheStore(kv, { encryption: { key } });
    await store.set("/a", cachedPage("one"), { tags: [], ttlMs: 60_000 });
    await expect(store.get("/a")).resolves.toEqual(cachedPage("one"));
    await expect(store.get("/a")).resolves.toEqual(cachedPage("one"));
  });

  it("waits for deleting an undecodable encrypted entry", async () => {
    const { entries, kv } = fakeKv(),
      gate = Promise.withResolvers<undefined>(),
      gated = {
        ...kv,
        delete: async (name: string): Promise<void> => {
          await gate.promise;
          await kv.delete(name);
        },
      },
      store = createKvPageCacheStore(gated, { encryption: { key } });
    entries.set("page-cache:entry:/a", {
      expirationTtl: undefined,
      value: JSON.stringify({
        expiresAt: Date.now() + 60_000,
        tags: [],
        value: "kamski-enc-v1.invalid.invalid",
      }),
    });
    const pending = store.get("/a");
    await expectPending(pending);
    gate.resolve(undefined);
    await expect(pending).resolves.toBeUndefined();
    expect(entries.has("page-cache:entry:/a")).toBe(false);
  });

  it("does not delete entries when the tag index is missing", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    seedEntry(entries, "Stryker was here!", ["numbers"]);
    await store.invalidateTags(["numbers"]);
    expect(entries.has("page-cache:entry:Stryker was here!")).toBe(true);
  });

  it("rejects a legacy tag index holding non-strings", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    seedEntry(entries, "a", ["numbers"]);
    entries.set("page-cache:tag:numbers", {
      expirationTtl: undefined,
      value: JSON.stringify({ expiresAt: Date.now() + 60_000, keys: ["a", 1] }),
    });
    await store.invalidateTags(["numbers"]);
    expect(entries.has("page-cache:entry:a")).toBe(true);
  });
});

describe("kv page cache pruning", () => {
  it("keeps generations from the stored epoch", async () => {
    const { entries, kv } = fakeKv();
    entries.set("page-cache:generation-epoch", { expirationTtl: undefined, value: "1" });
    entries.set("page-cache:generation:numbers", {
      expirationTtl: undefined,
      value: String(TAG_GENERATION_EPOCH_SCALE + 1),
    });
    const result = await pruneKvPageCacheStore(kv);
    expect(result.generationsDeleted).toBe(0);
    expect(entries.has("page-cache:generation:numbers")).toBe(true);
  });

  it("stops listing when a page has no cursor", async () => {
    const { kv } = fakeKv();
    let lists = 0;
    const result = await pruneKvPageCacheStore({
      ...kv,
      list: async () => {
        lists += 1;
        return { keys: [], list_complete: false };
      },
    });
    expect(result).toEqual({
      generationsDeleted: 0,
      tagIndexesDeleted: 0,
      tagIndexesRewritten: 0,
    });
    expect(lists).toBe(2);
  });
});

describe("store value codec", () => {
  it("accepts a 32 byte key and rejects shorter keys by name", () => {
    expect(createStoreValueCodec({ key }, "session").encrypted).toBe(true);
    expect(() => createStoreValueCodec({ key: "k".repeat(31) }, "session")).toThrow(
      "store encryption key must be at least 32 bytes",
    );
    expect(() => createStoreValueCodec({ key, previousKeys: ["k".repeat(31)] }, "session")).toThrow(
      "store encryption previous key must be at least 32 bytes",
    );
  });

  it("validates previous keys as an array of at most four", () => {
    expect(() => createStoreValueCodec({ key, previousKeys: "old" } as never, "session")).toThrow(
      "store encryption previousKeys must be an array of strings",
    );
    const previousKeys = ["a", "b", "c", "d"].map((char) => char.repeat(32));
    expect(createStoreValueCodec({ key, previousKeys }, "session").encrypted).toBe(true);
  });

  it("round-trips plaintexts of every padding length", async () => {
    const codec = createStoreValueCodec({ key }, "session");
    await Promise.all(
      ["a", "ab", "abc", "abcd", "abcde"].map(async (plaintext) => {
        const encoded = await codec.encode(plaintext, "ctx");
        await expect(codec.decode(encoded, "ctx")).resolves.toBe(plaintext);
      }),
    );
  });

  it("rejects stored values without the prefix or with extra parts", async () => {
    const codec = createStoreValueCodec({ key }, "session"),
      encoded = await codec.encode("secret", "ctx");
    await expect(codec.decode(encoded.slice("kamski-enc-v1.".length), "ctx")).resolves.toBe(
      undefined,
    );
    await expect(
      codec.decode(`aaaaaaaaaaaaaa${encoded.slice("kamski-enc-v1.".length)}`, "ctx"),
    ).resolves.toBeUndefined();
    await expect(codec.decode(`${encoded}.extra`, "ctx")).resolves.toBeUndefined();
  });

  it("rejects base64url parts holding whitespace", async () => {
    const codec = createStoreValueCodec({ key }, "session"),
      encoded = await codec.encode("secret", "ctx"),
      [prefix, iv, ciphertext] = encoded.split(".") as [string, string, string];
    await expect(codec.decode(`${prefix}.${iv}. ${ciphertext}`, "ctx")).resolves.toBeUndefined();
    await expect(codec.decode(`${prefix}. ${iv}.${ciphertext}`, "ctx")).resolves.toBeUndefined();
    await expect(codec.decode(`${prefix}.${iv}.${ciphertext} `, "ctx")).resolves.toBeUndefined();
    await expect(codec.decode(`${prefix}.${iv}.${ciphertext}=`, "ctx")).resolves.toBeUndefined();
  });

  it("rejects an iv that is not 12 bytes", async () => {
    const codec = createStoreValueCodec({ key }, "session"),
      encoder = new TextEncoder(),
      digest = await crypto.subtle.digest(
        "SHA-256",
        encoder.encode(`kamski.store-encryption.v1\0session\0${key}`),
      ),
      cryptoKey = await crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, [
        "encrypt",
      ]),
      iv = new Uint8Array(16).fill(7),
      ciphertext = await crypto.subtle.encrypt(
        { additionalData: encoder.encode("ctx"), iv, name: "AES-GCM" },
        cryptoKey,
        encoder.encode("secret"),
      ),
      encode = encodeBase64Url;
    const stored = `kamski-enc-v1.${encode(iv)}.${encode(new Uint8Array(ciphertext))}`;
    await expect(codec.decode(stored, "ctx")).resolves.toBeUndefined();
  });
});

describe("unencrypted store value codec", () => {
  it("refuses stored values carrying the encryption prefix", async () => {
    const codec = createStoreValueCodec(undefined, "session");
    await expect(codec.decode("kamski-enc-v1.payload", "ctx")).resolves.toBeUndefined();
    await expect(codec.decode("plain", "ctx")).resolves.toBe("plain");
  });
});
