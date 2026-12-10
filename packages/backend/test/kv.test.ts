import { describe, expect, it } from "vite-plus/test";
import { createKvSessionStore, type KvNamespaceLike } from "../src/index.ts";
import {
  describeSessionStoreContract,
  type SessionStoreContractData,
} from "./session-store-contract.ts";

interface FakeKv {
  kv: KvNamespaceLike;
  entries: Map<string, { value: string; expirationTtl: number | undefined }>;
}

function fakeKv(): FakeKv {
  const entries = new Map<string, { value: string; expirationTtl: number | undefined }>();
  return {
    entries,
    kv: {
      delete: async (key: string): Promise<void> => {
        entries.delete(key);
      },
      get: async (key: string): Promise<string | null> => entries.get(key)?.value ?? null,
      put: async (
        key: string,
        value: string,
        options?: { expirationTtl?: number },
      ): Promise<void> => {
        if (options?.expirationTtl !== undefined && options.expirationTtl < 60) {
          throw new Error("expirationTtl must be at least 60 seconds");
        }
        entries.set(key, { expirationTtl: options?.expirationTtl, value });
      },
    },
  };
}

describeSessionStoreContract("createKvSessionStore", () => ({
  cleanup: () => {},
  store: createKvSessionStore<SessionStoreContractData>(fakeKv().kv),
}));

describe("createKvSessionStore", () => {
  it("stores under the default prefix without a kv ttl when no ttl is given", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvSessionStore<{ userId: string }>(kv);
    await store.set("a", { userId: "7" });
    expect([...entries.keys()]).toEqual(["session:a"]);
    expect(entries.get("session:a")?.expirationTtl).toBeUndefined();
  });

  it("uses a custom prefix", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvSessionStore<{ userId: string }>(kv, { prefix: "s:" });
    await store.set("a", { userId: "7" });
    expect([...entries.keys()]).toEqual(["s:a"]);
  });

  it("passes the ttl to kv as expirationTtl, rounded up", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvSessionStore<{ userId: string }>(kv);
    await store.set("a", { userId: "7" }, { ttlSeconds: 3600.2 });
    expect(entries.get("session:a")?.expirationTtl).toBe(3601);
  });

  it("does not extend a short ttl to the kv minimum", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvSessionStore<{ userId: string }>(kv);
    await store.set("a", { userId: "7" }, { ttlSeconds: 0.001 });
    expect(entries.get("session:a")?.expirationTtl).toBe(60);
    await new Promise<void>((resolvePromise) => {
      setTimeout(resolvePromise, 10);
    });
    await expect(store.get("a")).resolves.toBeUndefined();
    expect(entries.size).toBe(0);
  });

  it("treats values it cannot read as missing and removes them", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvSessionStore<{ userId: string }>(kv);
    entries.set("session:broken", { expirationTtl: undefined, value: "{not json" });
    entries.set("session:scalar", { expirationTtl: undefined, value: "42" });
    entries.set("session:nodata", { expirationTtl: undefined, value: "{}" });
    entries.set("session:badexpiry", {
      expirationTtl: undefined,
      value: JSON.stringify({ data: { userId: "7" }, expiresAt: "soon" }),
    });
    await expect(store.get("broken")).resolves.toBeUndefined();
    await expect(store.get("scalar")).resolves.toBeUndefined();
    await expect(store.get("nodata")).resolves.toBeUndefined();
    await expect(store.get("badexpiry")).resolves.toBeUndefined();
    expect(entries.size).toBe(0);
  });
});
