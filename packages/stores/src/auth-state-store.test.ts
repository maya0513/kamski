import { describe, expect, it, vi } from "vite-plus/test";
import { createMemoryAuthStateStore, defineDeferredAuthStateStore } from "./index.ts";
import { createKvAuthStateStore } from "./kv.ts";
import { fakeKv } from "./fake-kv.test-helpers.ts";

describe("createMemoryAuthStateStore", () => {
  it("takes a stored value once", async () => {
    const store = createMemoryAuthStateStore<{ n: number }>();
    await store.put("a", { n: 1 }, 60);
    await expect(store.take("a")).resolves.toEqual({ n: 1 });
    await expect(store.take("a")).resolves.toBeNull();
  });

  it("expires entries and evicts the oldest beyond the bound", async () => {
    vi.useFakeTimers();
    try {
      const store = createMemoryAuthStateStore<number>({ maxEntries: 2 });
      await store.put("a", 1, 10);
      await store.put("b", 2, 100);
      await store.put("c", 3, 100);
      await expect(store.take("a")).resolves.toBeNull();
      vi.advanceTimersByTime(101_000);
      await expect(store.take("b")).resolves.toBeNull();
      await expect(store.take("c")).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("sweeps expired entries when another value is put", async () => {
    vi.useFakeTimers();
    try {
      const store = createMemoryAuthStateStore<number>();
      await store.put("a", 1, 10);
      vi.advanceTimersByTime(11_000);
      await store.put("b", 2, 10);
      await expect(store.take("a")).resolves.toBeNull();
      await expect(store.take("b")).resolves.toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a non-positive bound", () => {
    expect(() => createMemoryAuthStateStore({ maxEntries: 0 })).toThrow("positive integer");
  });
});

describe("createKvAuthStateStore", () => {
  it("stores under the prefix and takes once", async () => {
    const { kv, entries } = fakeKv(),
      store = createKvAuthStateStore<{ n: number }>(kv);
    await store.put("a", { n: 1 }, 30);
    expect(entries.get("auth-state:a")?.expirationTtl).toBe(60);
    await expect(store.take("a")).resolves.toEqual({ n: 1 });
    await expect(store.take("a")).resolves.toBeNull();
  });

  it("answers null for a malformed stored value", async () => {
    const { kv, entries } = fakeKv(),
      store = createKvAuthStateStore<number>(kv, { prefix: "state:" });
    entries.set("state:a", { expirationTtl: 60, value: "not json" });
    await expect(store.take("a")).resolves.toBeNull();
  });
});

describe("defineDeferredAuthStateStore", () => {
  it("initializes from the bound environment and delegates put and take", async () => {
    const { kv, entries } = fakeKv(),
      deferred = defineDeferredAuthStateStore<{ n: number }>(
        (env) =>
          env === undefined
            ? createMemoryAuthStateStore<{ n: number }>()
            : createKvAuthStateStore<{ n: number }>((env as { AUTH_STATE: typeof kv }).AUTH_STATE),
        { scope: "shared" },
      );
    deferred.bind(undefined);
    const env = { AUTH_STATE: kv };
    deferred.bind(env);
    deferred.bind(env);
    await deferred.store.put("a", { n: 1 }, 60);
    expect(entries.has("auth-state:a")).toBe(true);
    await expect(deferred.store.take("a")).resolves.toEqual({ n: 1 });
    await expect(deferred.store.take("a")).resolves.toBeNull();
  });

  it("initializes a memory store on first use without a bind", async () => {
    const deferred = defineDeferredAuthStateStore<number>(
      (env) =>
        env === undefined ? createMemoryAuthStateStore<number>() : createMemoryAuthStateStore(),
      { scope: "process" },
    );
    await deferred.store.put("a", 1, 60);
    await expect(deferred.store.take("a")).resolves.toBe(1);
    deferred.bind({});
    await deferred.store.put("b", 2, 60);
    await expect(deferred.store.take("b")).resolves.toBe(2);
  });
});
