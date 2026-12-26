import { describe, expect, it, vi } from "vite-plus/test";
import { createMemoryAuthStateStore } from "./auth-state-store.ts";
import { createKvAuthStateStore } from "./auth-state-store-kv.ts";
import {
  assertListOptions,
  assertObjectKey,
  compareObjectKeys,
  createMemoryObjectStore,
  etagOf,
  resolvePutOptions,
} from "./object-store.ts";
import { resolvePageCacheStore } from "./page-cache-declaration.ts";
import { createMemoryRateLimitStore } from "./rate-limit-store.ts";
import { createMemorySessionStore } from "./session-store.ts";

describe("auth state store edges", () => {
  it("names the bound in the error", () => {
    expect(() => createMemoryAuthStateStore({ maxEntries: 0 })).toThrow(
      "auth state store maxEntries must be a positive integer",
    );
  });

  it("sweeps only expired entries on put and keeps capacity for live ones", async () => {
    vi.useFakeTimers();
    try {
      const store = createMemoryAuthStateStore<number>({ maxEntries: 2 });
      await store.put("old", 1, 10);
      await store.put("live", 2, 100);
      vi.advanceTimersByTime(10_000);
      await store.put("new", 3, 100);
      await expect(store.take("live")).resolves.toBe(2);
      await expect(store.take("new")).resolves.toBe(3);
      await expect(store.take("old")).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("expires exactly at the ttl boundary and not before", async () => {
    vi.useFakeTimers();
    try {
      const store = createMemoryAuthStateStore<number>();
      await store.put("a", 1, 10);
      vi.advanceTimersByTime(9999);
      await expect(store.take("a")).resolves.toBe(1);
      await store.put("b", 2, 10);
      vi.advanceTimersByTime(10_000);
      await expect(store.take("b")).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("replacing an id refreshes its eviction order", async () => {
    const store = createMemoryAuthStateStore<number>({ maxEntries: 2 });
    await store.put("a", 1, 100);
    await store.put("b", 2, 100);
    await store.put("a", 3, 100);
    await store.put("c", 4, 100);
    await expect(store.take("b")).resolves.toBeNull();
    await expect(store.take("a")).resolves.toBe(3);
    await expect(store.take("c")).resolves.toBe(4);
  });

  it("propagates kv write and delete failures", async () => {
    const failing = {
      delete: async (): Promise<void> => {
        throw new Error("kv delete failed");
      },
      get: async (): Promise<string> => JSON.stringify(1),
      put: async (): Promise<void> => {
        throw new Error("kv put failed");
      },
    };
    const store = createKvAuthStateStore<number>(failing);
    await expect(store.put("a", 1, 60)).rejects.toThrow("kv put failed");
    await expect(store.take("a")).rejects.toThrow("kv delete failed");
  });
});

describe("object store edges", () => {
  it("rejects non-string and empty keys with the exact message", () => {
    const message = 'object key must be a relative path without empty, "." or ".." segments: 42';
    expect(() => assertObjectKey(42 as unknown as string)).toThrow(TypeError);
    expect(() => assertObjectKey(42 as unknown as string)).toThrow(message);
    expect(() => assertObjectKey("")).toThrow(
      'object key must be a relative path without empty, "." or ".." segments: ""',
    );
  });

  it("accepts a 1024 character key and a trailing slash lookalike segment", () => {
    expect(assertObjectKey("a".repeat(1024))).toHaveLength(1024);
    expect(() => assertObjectKey("a".repeat(1025))).toThrow("relative path");
    expect(assertObjectKey("a/b")).toBe("a/b");
    expect(() => assertObjectKey("/a")).toThrow("relative path");
  });

  it("names the list limit and content type in errors", () => {
    expect(() => assertListOptions({ limit: 0 })).toThrow(
      "object store list limit must be an integer from 1 to 1000",
    );
    expect(() => resolvePutOptions({ contentType: "" })).toThrow(
      "object contentType must be a non-empty string",
    );
    expect(() => createMemoryObjectStore({ maxEntries: 0 })).toThrow(
      "memory object store maxEntries must be a positive integer",
    );
  });

  it("compares equal keys as equal and orders distinct keys", () => {
    expect(compareObjectKeys("a", "a")).toBe(0);
    expect(compareObjectKeys("a", "b")).toBe(-1);
    expect(compareObjectKeys("b", "a")).toBe(1);
  });

  it("zero-pads etag bytes", async () => {
    const etag = await etagOf(new TextEncoder().encode(""));
    expect(etag).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
});

describe("page cache declaration edges", () => {
  const store = {
    scope: "process",
    get: async (): Promise<undefined> => undefined,
    invalidateTags: async (): Promise<void> => undefined,
    set: async (): Promise<void> => undefined,
  };

  it("rejects declarations missing any single method", () => {
    for (const partial of [
      { invalidateTags: store.invalidateTags, scope: store.scope, set: store.set },
      { get: store.get, invalidateTags: store.invalidateTags, scope: store.scope },
      { get: store.get, scope: store.scope, set: store.set },
      { get: 1, invalidateTags: store.invalidateTags, scope: store.scope, set: store.set },
      { get: store.get, invalidateTags: store.invalidateTags, set: store.set, scope: "global" },
      "store",
      42,
      null,
    ]) {
      expect(() => resolvePageCacheStore(partial, {})).toThrow(
        'kamski server file pageCacheStore must be a page cache store (get/set/invalidateTags, declaring scope "process", "host", or "shared") or a function returning one',
      );
    }
  });

  it("rejects a factory resolving to a partial store", () => {
    expect(() => resolvePageCacheStore(() => ({ get: store.get }), {})).toThrow(
      "must resolve to a page cache store",
    );
    expect(resolvePageCacheStore(store, {})).toBe(store);
  });
});

describe("rate limit store edges", () => {
  it("names each invalid option in its error", async () => {
    const store = createMemoryRateLimitStore();
    const message = "rate limit store key must be a non-empty string of at most 1024 characters";
    await expect(
      store.consume(42 as unknown as string, { limit: 1, now: 0, windowMs: 1000 }),
    ).rejects.toThrow(message);
    await expect(store.consume("", { limit: 1, now: 0, windowMs: 1000 })).rejects.toThrow(message);
    await expect(
      store.consume("k".repeat(1025), { limit: 1, now: 0, windowMs: 1000 }),
    ).rejects.toThrow(message);
    await expect(
      store.consume("k".repeat(1024), { limit: 1, now: 0, windowMs: 1000 }),
    ).resolves.toMatchObject({ allowed: true });
    await expect(store.consume("k", { limit: 0, now: 0, windowMs: 1000 })).rejects.toThrow(
      "rate limit limit must be a positive integer",
    );
    await expect(store.consume("k", { limit: 1, now: 0, windowMs: 0 })).rejects.toThrow(
      "rate limit windowMs must be a positive integer",
    );
    await expect(
      store.consume("k", { limit: 1, now: "0" as unknown as number, windowMs: 1000 }),
    ).rejects.toThrow("rate limit now must be a finite non-negative timestamp");
    await expect(
      store.consume("k", { limit: 1, now: Number.MAX_SAFE_INTEGER, windowMs: 1000 }),
    ).rejects.toThrow("rate limit now must be a finite non-negative timestamp");
  });

  it("rejects invalid keys on peek, record and reset too", async () => {
    const store = createMemoryRateLimitStore();
    await expect(store.peek("", { limit: 1, now: 0, windowMs: 1000 })).rejects.toThrow(
      "rate limit store key",
    );
    await expect(store.record("", { now: 0, windowMs: 1000 })).rejects.toThrow(
      "rate limit store key",
    );
    await expect(store.reset("")).rejects.toThrow("rate limit store key");
  });
});

describe("memory session store clone edges", () => {
  it("names the bound in the error", () => {
    expect(() => createMemorySessionStore({ maxEntries: 0 })).toThrow(
      "memory session store maxEntries must be a positive integer",
    );
  });

  it("clones plain data deeply, including __proto__ keys and sparse arrays", async () => {
    const store = createMemorySessionStore<unknown>();
    const data = JSON.parse('{"__proto__":{"polluted":true},"nested":{"n":1}}') as Record<
      string,
      unknown
    >;
    await store.set("s", data);
    const entry = await store.get("s");
    const cloned = entry?.data as Record<string, unknown>;
    expect(Object.hasOwn(cloned, "__proto__")).toBe(true);
    expect((cloned["__proto__"] as { polluted: boolean }).polluted).toBe(true);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    (data["nested"] as { n: number }).n = 2;
    expect((cloned["nested"] as { n: number }).n).toBe(1);

    const sparse: unknown[] = [];
    sparse.length = 3;
    sparse[2] = "x";
    await store.set("arr", sparse);
    const arrEntry = await store.get("arr");
    const clonedArr = arrEntry?.data as unknown[];
    expect(clonedArr).toHaveLength(3);
    expect(0 in clonedArr).toBe(false);
    expect(clonedArr[2]).toBe("x");
  });

  it("keeps custom-prototype and null-prototype objects intact by value", async () => {
    const store = createMemorySessionStore<unknown>();
    const boxPrototype = { custom: true };
    const box = Object.assign(Object.create(boxPrototype) as object, { n: 1 });
    await store.set("box", { box });
    const entry = await store.get("box");
    const cloned = entry?.data as { box: { n: number } };
    expect(cloned.box).not.toBe(box);
    expect(Object.getPrototypeOf(cloned.box)).toBe(Object.prototype);
    expect(cloned.box.n).toBe(1);

    const nullProto: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    nullProto["a"] = { b: 2 };
    await store.set("np", nullProto);
    const npEntry = await store.get("np");
    const npCloned = npEntry?.data as Record<string, unknown>;
    expect(npCloned["a"]).toEqual({ b: 2 });
    expect(npCloned["a"]).not.toBe(nullProto["a"]);
    expect(Object.getPrototypeOf(npCloned)).toBe(Object.prototype);

    await store.set("date", { at: new Date(5000) });
    const dateEntry = await store.get("date");
    const dateCloned = dateEntry?.data as { at: Date };
    expect(dateCloned.at).toBeInstanceOf(Date);
    expect(dateCloned.at.getTime()).toBe(5000);

    const withFn = { fn: (): number => 1 };
    await store.set("fn", withFn);
    const fnEntry = await store.get("fn");
    expect(fnEntry?.data).toBe(withFn);
  });

  it("expires exactly at the expiry instant", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1000);
      const store = createMemorySessionStore<number>();
      await store.set("s", 1, { ttlSeconds: 5 });
      vi.setSystemTime(5999);
      await expect(store.get("s")).resolves.toMatchObject({ data: 1 });
      vi.setSystemTime(6000);
      await expect(store.get("s")).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("memory session store __proto__ descriptor", () => {
  it("clones __proto__ as a writable enumerable configurable property", async () => {
    const store = createMemorySessionStore<unknown>();
    await store.set("s", JSON.parse('{"__proto__":{"polluted":true}}') as unknown);
    const entry = await store.get("s");
    const descriptor = Object.getOwnPropertyDescriptor(entry?.data, "__proto__");
    expect(descriptor).toMatchObject({ configurable: true, enumerable: true, writable: true });
  });
});
