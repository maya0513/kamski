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

interface GatedKv {
  entries: Map<string, string>;
  kv: KvNamespaceLike;
  release(): void;
}

function gatedKv(): GatedKv {
  const entries = new Map<string, string>(),
    releases: (() => void)[] = [],
    wait = async (): Promise<void> =>
      new Promise<void>((resolvePromise) => {
        releases.push(resolvePromise);
      });
  return {
    entries,
    kv: {
      delete: async (key: string): Promise<void> => {
        await wait();
        entries.delete(key);
      },
      get: async (key: string): Promise<string | null> => entries.get(key) ?? null,
      put: async (key: string, value: string): Promise<void> => {
        await wait();
        entries.set(key, value);
      },
    },
    release: (): void => {
      releases.shift()?.();
    },
  };
}

async function expectPending(promise: Promise<unknown>): Promise<void> {
  let settled = false;
  const observed = promise.then(() => {
    settled = true;
  });
  expect(observed).toBeInstanceOf(Promise);
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 0);
  });
  expect(settled).toBe(false);
}

describe("createKvSessionStore awaiting kv operations", () => {
  it("does not settle set or delete until kv settles", async () => {
    const gated = gatedKv(),
      store = createKvSessionStore<{ userId: string }>(gated.kv),
      setting = store.set("a", { userId: "7" });
    await expectPending(setting);
    gated.release();
    await setting;
    const deleting = store.delete("a");
    await expectPending(deleting);
    gated.release();
    await deleting;
    expect(gated.entries.size).toBe(0);
  });

  it("does not settle cleanup of an unreadable value until kv settles", async () => {
    const gated = gatedKv(),
      store = createKvSessionStore<{ userId: string }>(gated.kv);
    gated.entries.set("session:a", "{not json");
    const getting = store.get("a");
    await expectPending(getting);
    gated.release();
    await expect(getting).resolves.toBeUndefined();
    expect(gated.entries.size).toBe(0);
  });

  it("deletes an existing value for a zero or negative ttl and waits for kv", async () => {
    const gated = gatedKv(),
      store = createKvSessionStore<{ userId: string }>(gated.kv);
    gated.entries.set("session:a", JSON.stringify({ data: { userId: "7" } }));
    const zero = store.set("a", { userId: "8" }, { ttlSeconds: 0 });
    await expectPending(zero);
    gated.release();
    await zero;
    expect(gated.entries.size).toBe(0);
    gated.entries.set("session:a", JSON.stringify({ data: { userId: "7" } }));
    const negative = store.set("a", { userId: "8" }, { ttlSeconds: -1 });
    await expectPending(negative);
    gated.release();
    await negative;
    expect(gated.entries.size).toBe(0);
  });
});
