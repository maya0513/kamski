import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vite-plus/test";
import { createD1PageCacheStore, createD1SessionStore } from "./d1.ts";
import { defineSecret } from "@kamski-js/core";
import { createMemoryPageCacheStore, createMemorySessionStore, storeEncryption } from "./index.ts";
import { createKvPageCacheStore, pruneKvPageCacheStore } from "./kv.ts";
import { createSqlitePageCacheStore, createSqliteSessionStore } from "./sqlite.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { fakeKv } from "./fake-kv.test-helpers.ts";
import { cachedPage } from "./page-cache.test-contract.ts";

const current = "current-store-encryption-key-0123456789";
const previous = "previous-store-encryption-key-012345678";
const wrong = "wrong-store-encryption-key-0123456789ab";
const encryption = { key: current, previousKeys: [previous] };

interface Data {
  name: string;
  role: string;
}

function tempPath(): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), "kamski-encryption-"));
  return { dir, path: join(dir, "store.db") };
}

describe("store encryption declaration", () => {
  it("derives the declaration from a secret spec and its previous secret", () => {
    const spec = defineSecret({
      developmentDefault: current,
      name: "STORE_SECRET",
      previousName: "STORE_SECRET_PREVIOUS",
    });
    expect(storeEncryption(spec, { STORE_SECRET: current })).toEqual({
      secret: spec,
      env: { STORE_SECRET: current },
    });
  });

  it("resolves the secret lazily so builds need no production secret", async () => {
    const spec = defineSecret({
      developmentDefault: current,
      name: "STORE_SECRET",
      previousName: "STORE_SECRET_PREVIOUS",
    });
    const missing = createMemorySessionStore<Data>({ encryption: storeEncryption(spec, {}) });
    await expect(missing.set("a", { name: "Mina", role: "member" })).rejects.toThrow(
      "STORE_SECRET must be set in production",
    );
    const store = createMemorySessionStore<Data>({
      encryption: storeEncryption(spec, {
        STORE_SECRET: wrong,
        STORE_SECRET_PREVIOUS: previous,
      }),
    });
    await store.set("a", { name: "Mina", role: "member" }, { ttlSeconds: 60 });
    await expect(store.get("a")).resolves.toMatchObject({ data: { name: "Mina" } });
    const repeated = createMemorySessionStore<Data>({
      encryption: storeEncryption(spec, {
        STORE_SECRET: wrong,
        STORE_SECRET_PREVIOUS: wrong,
      }),
    });
    await expect(repeated.set("a", { name: "Mina", role: "member" })).rejects.toThrow(
      "must not repeat",
    );
    expect(() =>
      createMemorySessionStore({
        encryption: { secret: { name: "", developmentDefault: current } } as never,
      }),
    ).toThrow("secret name");
  });

  it("rejects malformed key declarations", () => {
    const invalid: unknown[] = [
      "key",
      null,
      [],
      { key: 42 },
      { key: "short" },
      { key: current, previousKeys: previous },
      { key: current, previousKeys: [42] },
      { key: current, previousKeys: ["short"] },
      { key: current, previousKeys: [current] },
      {
        key: current,
        previousKeys: [previous, `${previous}1`, `${previous}2`, `${previous}3`, `${previous}4`],
      },
    ];
    for (const value of invalid) {
      expect(() => createMemorySessionStore({ encryption: value as never })).toThrow(
        /store encryption/u,
      );
    }
  });
});

describe("encrypted session stores", () => {
  it("round-trips through the memory store and its compare-and-set update", async () => {
    const store = createMemorySessionStore<Data>({ encryption });
    await expect(store.get("missing")).resolves.toBeUndefined();
    await store.set("a", { name: "Mina", role: "member" }, { ttlSeconds: 60 });
    await expect(store.get("a")).resolves.toMatchObject({
      data: { name: "Mina", role: "member" },
    });
    await expect(store.updateIfPresent?.("a", { name: "Mina", role: "admin" })).resolves.toBe(true);
    await expect(store.get("a")).resolves.toMatchObject({ data: { role: "admin" } });
    const decrypt = vi.spyOn(crypto.subtle, "decrypt").mockRejectedValue(new Error("unavailable"));
    await expect(store.get("a")).resolves.toBeUndefined();
    decrypt.mockRestore();
    await expect(store.get("a")).resolves.toBeUndefined();
  });

  it("stores ciphertext in sqlite, reads old keys, rewrites with the current key, and refuses plaintext", async () => {
    const { dir, path } = tempPath();
    try {
      const old = createSqliteSessionStore<Data>({ encryption: { key: previous }, path });
      await old.set("a", { name: "Secret Name", role: "member" });
      old.close();
      const raw = new DatabaseSync(path);
      const stored = raw.prepare("SELECT data FROM sessions WHERE id = ?").get("a") as {
        data: string;
      };
      expect(stored.data).toMatch(/^kamski-enc-v1\./u);
      expect(stored.data).not.toContain("Secret Name");
      raw.close();

      const rotated = createSqliteSessionStore<Data>({ encryption, path });
      await expect(rotated.get("a")).resolves.toMatchObject({ data: { name: "Secret Name" } });
      await rotated.set("a", { name: "Secret Name", role: "admin" });
      await rotated.set("plain", { name: "Plain", role: "member" });
      rotated.close();

      const currentOnly = createSqliteSessionStore<Data>({ encryption: { key: current }, path });
      await expect(currentOnly.get("a")).resolves.toMatchObject({ data: { role: "admin" } });
      currentOnly.close();
      const oldOnly = createSqliteSessionStore<Data>({ encryption: { key: previous }, path });
      await expect(oldOnly.get("a")).resolves.toBeUndefined();
      oldOnly.close();

      const plain = createSqliteSessionStore<Data>({ path });
      await expect(plain.get("plain")).resolves.toBeUndefined();
      await plain.set("legacy", { name: "Legacy", role: "member" });
      plain.close();
      const encrypted = createSqliteSessionStore<Data>({ encryption, path });
      await expect(encrypted.get("legacy")).resolves.toBeUndefined();
      encrypted.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("binds ciphertext to the session id and rejects malformed envelopes in sqlite", async () => {
    const { dir, path } = tempPath();
    try {
      const store = createSqliteSessionStore<Data>({ encryption, path });
      await store.set("a", { name: "Mina", role: "member" });
      store.close();
      const raw = new DatabaseSync(path);
      raw.exec(
        "INSERT INTO sessions (id, data, expires_at) SELECT 'b', data, expires_at FROM sessions WHERE id = 'a'",
      );
      const malformed = [
        "kamski-enc-v1.onlyonepart",
        "kamski-enc-v1.!!!.AAAA",
        "kamski-enc-v1.A.AAAA",
        "kamski-enc-v1.AAAA.!!!",
        "kamski-enc-v1.AAAAAAAAAAAAAAAA.AAAA",
      ];
      for (const [index, value] of malformed.entries()) {
        raw
          .prepare("INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, NULL)")
          .run(`bad-${index}`, value);
      }
      raw
        .prepare("INSERT INTO sessions (id, data, expires_at) VALUES ('blob', ?, NULL)")
        .run(new Uint8Array([0]));
      raw.close();
      const reopened = createSqliteSessionStore<Data>({ encryption, path });
      await expect(reopened.get("b")).resolves.toBeUndefined();
      await Promise.all(
        [...malformed.keys()].map(async (index) =>
          expect(reopened.get(`bad-${index}`)).resolves.toBeUndefined(),
        ),
      );
      await expect(reopened.get("blob")).resolves.toBeUndefined();
      reopened.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("round-trips through d1 and refuses the wrong key", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1SessionStore<Data>(compat.db, { encryption });
      await store.set("a", { name: "Secret Name", role: "member" });
      await expect(store.get("a")).resolves.toMatchObject({ data: { name: "Secret Name" } });
      const row = compat.raw.prepare("SELECT data FROM sessions WHERE id = ?").get("a") as {
        data: string;
      };
      expect(row.data).toMatch(/^kamski-enc-v1\./u);
      expect(row.data).not.toContain("Secret Name");
      const wrongKey = createD1SessionStore<Data>(compat.db, { encryption: { key: wrong } });
      await expect(wrongKey.get("a")).resolves.toBeUndefined();
    } finally {
      compat.close();
    }
  });
});

describe("encrypted page cache stores", () => {
  it("round-trips through the memory store", async () => {
    const store = createMemoryPageCacheStore(100_000, { encryption });
    await expect(store.get("missing")).resolves.toBeUndefined();
    await store.set("/a", cachedPage("Secret Title"), { tags: ["a"], ttlMs: 60_000 });
    await expect(store.get("/a")).resolves.toEqual(cachedPage("Secret Title"));
    const decrypt = vi
      .spyOn(crypto.subtle, "decrypt")
      .mockResolvedValue(new TextEncoder().encode("not json").buffer);
    await expect(store.get("/a")).resolves.toBeUndefined();
    decrypt.mockResolvedValue(new TextEncoder().encode("42").buffer);
    await expect(store.get("/a")).resolves.toBeUndefined();
    decrypt.mockRejectedValue(new Error("unavailable"));
    await expect(store.get("/a")).resolves.toBeUndefined();
    decrypt.mockRestore();
  });

  it("stores ciphertext in sqlite and refuses plaintext rows", async () => {
    const { dir, path } = tempPath();
    try {
      const plain = createSqlitePageCacheStore({ path });
      await plain.set("/legacy", cachedPage("Legacy"), { tags: [], ttlMs: 60_000 });
      plain.close();
      const store = createSqlitePageCacheStore({ encryption, path });
      await expect(store.get("/legacy")).resolves.toBeUndefined();
      await store.set("/a", cachedPage("Secret Title"), { tags: ["a"], ttlMs: 60_000 });
      await expect(store.get("/a")).resolves.toEqual(cachedPage("Secret Title"));
      store.close();
      const raw = new DatabaseSync(path);
      const row = raw.prepare("SELECT value FROM page_cache WHERE key = ?").get("/a") as {
        value: string;
      };
      expect(row.value).toMatch(/^kamski-enc-v1\./u);
      expect(row.value).not.toContain("Secret Title");
      raw
        .prepare("INSERT INTO page_cache (key, value, expires_at) VALUES ('/blob', ?, ?)")
        .run(new Uint8Array([0]), Date.now() + 60_000);
      raw.close();
      const reopened = createSqlitePageCacheStore({ encryption, path });
      await expect(reopened.get("/blob")).resolves.toBeUndefined();
      reopened.close();
      const plainAgain = createSqlitePageCacheStore({ path });
      await expect(plainAgain.get("/a")).resolves.toBeUndefined();
      plainAgain.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("round-trips through d1", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1PageCacheStore(compat.db, { encryption });
      await store.set("/a", cachedPage("Secret Title"), { tags: [], ttlMs: 60_000 });
      await expect(store.get("/a")).resolves.toEqual(cachedPage("Secret Title"));
      const row = compat.raw.prepare("SELECT value FROM page_cache WHERE key = ?").get("/a") as {
        value: string;
      };
      expect(row.value).toMatch(/^kamski-enc-v1\./u);
      expect(row.value).not.toContain("Secret Title");
      compat.raw
        .prepare("INSERT INTO page_cache (key, value, expires_at) VALUES ('/blob', ?, ?)")
        .run(new Uint8Array([0]), Date.now() + 60_000);
      await expect(store.get("/blob")).resolves.toBeUndefined();
    } finally {
      compat.close();
    }
  });

  it("encrypts only the kv envelope value, reads old keys, and refuses plaintext and tampering", async () => {
    const { entries, kv } = fakeKv();
    const old = createKvPageCacheStore(kv, { encryption: { key: previous } });
    await old.set("/a", cachedPage("Secret Title"), { tags: ["a"], ttlMs: 60_000 });
    const raw = entries.get("page-cache:entry:/a")?.value ?? "";
    expect(raw).not.toContain("Secret Title");
    expect(JSON.parse(raw)).toMatchObject({ tags: ["a"] });
    expect((JSON.parse(raw) as { value: string }).value).toMatch(/^kamski-enc-v1\./u);

    const rotated = createKvPageCacheStore(kv, { encryption });
    await expect(rotated.get("/a")).resolves.toEqual(cachedPage("Secret Title"));
    await expect(rotated.get("/missing")).resolves.toBeUndefined();

    entries.set("page-cache:entry:/legacy", {
      expirationTtl: undefined,
      value: JSON.stringify({
        expiresAt: Date.now() + 60_000,
        tags: [],
        value: cachedPage("Legacy"),
      }),
    });
    await expect(rotated.get("/legacy")).resolves.toBeUndefined();
    expect(entries.has("page-cache:entry:/legacy")).toBe(false);

    const envelope = JSON.parse(raw) as { value: string };
    entries.set("page-cache:entry:/a", {
      expirationTtl: undefined,
      value: JSON.stringify({
        expiresAt: Date.now() + 60_000,
        tags: ["a"],
        value: `${envelope.value.slice(0, -2)}AA`,
      }),
    });
    await expect(rotated.get("/a")).resolves.toBeUndefined();
    expect(entries.has("page-cache:entry:/a")).toBe(false);

    await rotated.set("/b", cachedPage("Bee"), { tags: ["b"], ttlMs: 60_000 });
    await expect(pruneKvPageCacheStore(kv, { encryption })).resolves.toMatchObject({
      tagIndexesDeleted: 1,
    });
    const decrypt = vi
      .spyOn(crypto.subtle, "decrypt")
      .mockResolvedValue(new TextEncoder().encode("not json").buffer);
    await expect(rotated.get("/b")).resolves.toBeUndefined();
    decrypt.mockRestore();
  });
});
