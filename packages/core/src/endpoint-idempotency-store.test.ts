import { describe, expect, it } from "vite-plus/test";
import {
  assertEndpointIdempotencyStoreArgs,
  assertStoredEndpointResponse,
  createMemoryEndpointIdempotencyStore,
  defineDeferredEndpointIdempotencyStore,
  isEndpointIdempotencyStore,
} from "./endpoint-idempotency-store.ts";

const pending = { expiresAt: 1000, fingerprint: "fp", id: "claim-1" };
const response = {
  body: '{"id":"order-1"}',
  headers: [["content-type", "application/json"]] as const,
  status: 201,
};

describe("memory endpoint idempotency store", () => {
  it("claims once and reports the pending record to duplicates", async () => {
    const store = createMemoryEndpointIdempotencyStore();
    expect(store.scope).toBe("process");
    expect(await store.claim("key", pending, 0)).toEqual({ kind: "claimed" });
    expect(await store.claim("key", { ...pending, id: "claim-2" }, 1)).toEqual({
      kind: "duplicate",
      record: { ...pending, response: null },
    });
    expect(await store.peek("key", 1)).toEqual({ ...pending, response: null });
    expect(await store.peek("missing", 1)).toBeNull();
  });

  it("stores the completed response until its retention expires", async () => {
    const store = createMemoryEndpointIdempotencyStore();
    await store.claim("key", pending, 0);
    await store.complete("key", "claim-1", response, 5000, 10);
    expect(await store.peek("key", 4999)).toEqual({
      expiresAt: 5000,
      fingerprint: "fp",
      id: "claim-1",
      response,
    });
    expect(await store.peek("key", 5000)).toBeNull();
    expect(await store.claim("key", { ...pending, id: "claim-2" }, 5000)).toEqual({
      kind: "claimed",
    });
  });

  it("releases the claim at completion when retention has already passed", async () => {
    const store = createMemoryEndpointIdempotencyStore();
    await store.claim("key", pending, 0);
    await store.complete("key", "claim-1", response, 10, 10);
    await store.complete("key", "claim-1", response, 5000, 10);
    expect(await store.peek("key", 10)).toBeNull();
  });

  it("does not revive a claim after peek observes its expiry", async () => {
    const store = createMemoryEndpointIdempotencyStore();
    await store.claim("key", pending, 0);
    expect(await store.peek("key", 1000)).toBeNull();
    await store.complete("key", "claim-1", response, 5000, 1000);
    expect(await store.peek("key", 1000)).toBeNull();
  });

  it("ignores completion and release from a different claim id", async () => {
    const store = createMemoryEndpointIdempotencyStore();
    await store.claim("key", pending, 0);
    await store.complete("key", "other", response, 5000, 10);
    await store.release("key", "other");
    await store.complete("missing", "claim-1", response, 5000, 10);
    expect(await store.peek("key", 10)).toEqual({ ...pending, response: null });
    await store.release("key", "claim-1");
    expect(await store.peek("key", 10)).toBeNull();
  });

  it("reclaims a pending claim at its expiry instant", async () => {
    const store = createMemoryEndpointIdempotencyStore();
    await store.claim("key", pending, 0);
    expect(
      await store.claim("key", { expiresAt: 2000, fingerprint: "fp", id: "claim-2" }, 1000),
    ).toEqual({ kind: "claimed" });
    expect((await store.peek("key", 1000))?.id).toBe("claim-2");
    expect(await store.peek("key", 2001)).toBeNull();
  });

  it("reclaims an expired pending claim", async () => {
    const store = createMemoryEndpointIdempotencyStore();
    await store.claim("key", pending, 0);
    expect(
      await store.claim("key", { expiresAt: 2000, fingerprint: "fp", id: "claim-2" }, 1001),
    ).toEqual({ kind: "claimed" });
    expect((await store.peek("key", 1001))?.id).toBe("claim-2");
  });

  it("evicts expired entries before the oldest live entry at the cap", async () => {
    const store = createMemoryEndpointIdempotencyStore({ maxEntries: 2 });
    await store.claim("old", { expiresAt: 10, fingerprint: "fp", id: "a" }, 0);
    await store.claim("live", { expiresAt: 10_000, fingerprint: "fp", id: "b" }, 0);
    await store.claim("new", { expiresAt: 10_000, fingerprint: "fp", id: "c" }, 20);
    expect(await store.peek("old", 20)).toBeNull();
    expect((await store.peek("live", 20))?.id).toBe("b");
    await store.claim("newer", { expiresAt: 10_000, fingerprint: "fp", id: "d" }, 30);
    expect(await store.peek("live", 30)).toBeNull();
    expect((await store.peek("new", 30))?.id).toBe("c");
    expect((await store.peek("newer", 30))?.id).toBe("d");
  });

  it("sweeps an entry expiring exactly now before evicting the oldest live entry", async () => {
    const store = createMemoryEndpointIdempotencyStore({ maxEntries: 2 });
    await store.claim("live", { expiresAt: 10_000, fingerprint: "fp", id: "a" }, 0);
    await store.claim("expiring", { expiresAt: 20, fingerprint: "fp", id: "b" }, 0);
    await store.claim("new", { expiresAt: 10_000, fingerprint: "fp", id: "c" }, 20);
    expect((await store.peek("live", 20))?.id).toBe("a");
    expect(await store.peek("expiring", 20)).toBeNull();
    expect((await store.peek("new", 20))?.id).toBe("c");
  });

  it("keeps an expired claim below the cap until its completion arrives", async () => {
    const store = createMemoryEndpointIdempotencyStore({ maxEntries: 3 });
    await store.claim("key", { expiresAt: 10, fingerprint: "fp", id: "claim-1" }, 0);
    await store.claim("other", { expiresAt: 10_000, fingerprint: "fp", id: "claim-2" }, 20);
    await store.complete("key", "claim-1", response, 5000, 20);
    expect((await store.peek("key", 20))?.response).toEqual(response);
  });

  it("rejects a claim with invalid arguments", async () => {
    const store = createMemoryEndpointIdempotencyStore();
    await expect(store.claim("", pending, 0)).rejects.toThrow("store key");
    await expect(store.claim("key", { ...pending, id: "" }, 0)).rejects.toThrow("store id");
    await expect(store.claim("key", { ...pending, fingerprint: "" }, 0)).rejects.toThrow(
      "store fingerprint",
    );
  });

  it("rejects a non-positive cap", () => {
    expect(() => createMemoryEndpointIdempotencyStore({ maxEntries: 0 })).toThrow(
      "memory endpoint idempotency store maxEntries must be a positive integer",
    );
  });

  it("hands out copies so callers cannot mutate stored state", async () => {
    const store = createMemoryEndpointIdempotencyStore();
    await store.claim("key", pending, 0);
    const mutable = {
      body: "x",
      headers: [["content-type", "application/json"]] as [string, string][],
      status: 200,
    };
    await store.complete("key", "claim-1", mutable, 5000, 10);
    mutable.body = "y";
    const first = await store.peek("key", 10);
    expect(first?.response?.body).toBe("x");
    if (first?.response !== null && first?.response !== undefined) {
      (first.response as { body: string }).body = "z";
    }
    expect((await store.peek("key", 10))?.response?.body).toBe("x");
  });
});

describe("endpoint idempotency store declaration checks", () => {
  it("recognizes a store only with every method and a scope declaration", () => {
    const store = createMemoryEndpointIdempotencyStore();
    expect(isEndpointIdempotencyStore(store)).toBe(true);
    expect(isEndpointIdempotencyStore(null)).toBe(false);
    expect(isEndpointIdempotencyStore({ ...store, scope: undefined })).toBe(false);
    expect(isEndpointIdempotencyStore({ ...store, claim: undefined })).toBe(false);
    expect(isEndpointIdempotencyStore({ ...store, complete: undefined })).toBe(false);
    expect(isEndpointIdempotencyStore({ ...store, peek: undefined })).toBe(false);
    expect(isEndpointIdempotencyStore({ ...store, release: undefined })).toBe(false);
  });

  it("validates claim arguments", () => {
    expect(() => {
      assertEndpointIdempotencyStoreArgs("", "id", "fp");
    }).toThrow("store key");
    expect(() => {
      assertEndpointIdempotencyStoreArgs("k".repeat(1025), "id", "fp");
    }).toThrow("store key");
    expect(() => {
      assertEndpointIdempotencyStoreArgs("key", "", "fp");
    }).toThrow("store id");
    expect(() => {
      assertEndpointIdempotencyStoreArgs("key", "id", "");
    }).toThrow("store fingerprint");
    expect(() => {
      assertEndpointIdempotencyStoreArgs(1 as unknown as string, "id", "fp");
    }).toThrow("store key");
    expect(() => {
      assertEndpointIdempotencyStoreArgs("key", 1 as unknown as string, "fp");
    }).toThrow("store id");
    expect(() => {
      assertEndpointIdempotencyStoreArgs("key", "id", 1 as unknown as string);
    }).toThrow("store fingerprint");
    expect(() => {
      assertEndpointIdempotencyStoreArgs("k".repeat(1024), "id", "fp");
    }).not.toThrow();
    expect(() => {
      assertEndpointIdempotencyStoreArgs("key", "id", "fp");
    }).not.toThrow();
  });

  it("validates the stored response shape", async () => {
    const store = createMemoryEndpointIdempotencyStore();
    await store.claim("key", pending, 0);
    await expect(
      store.complete("key", "claim-1", { body: "x", headers: [], status: 99 }, 5000, 10),
    ).rejects.toThrow("integer status from 100 to 599");
    expect(() => {
      assertStoredEndpointResponse({ body: "x", headers: [], status: 600 });
    }).toThrow("integer status");
    expect(() => {
      assertStoredEndpointResponse({ body: "x", headers: [], status: 200.5 });
    }).toThrow("integer status");
    expect(() => {
      assertStoredEndpointResponse({
        body: 1 as unknown as string,
        headers: [],
        status: 200,
      });
    }).toThrow("string body");
    expect(() => {
      assertStoredEndpointResponse({
        body: "x",
        headers: [["only-name"]] as unknown as [string, string][],
        status: 200,
      });
    }).toThrow("[name, value] pairs");
    expect(() => {
      assertStoredEndpointResponse({ body: "x", headers: [["", "v"]], status: 200 });
    }).toThrow("[name, value] pairs");
    expect(() => {
      assertStoredEndpointResponse({
        body: "x",
        headers: [["name", 1]] as unknown as [string, string][],
        status: 200,
      });
    }).toThrow("[name, value] pairs");
    expect(() => {
      assertStoredEndpointResponse(null as unknown as typeof response);
    }).toThrow("integer status");
    expect(() => {
      assertStoredEndpointResponse({ body: "x", headers: [], status: 100 });
    }).not.toThrow();
    expect(() => {
      assertStoredEndpointResponse({ body: "x", headers: [], status: 599 });
    }).not.toThrow();
    expect(() => {
      assertStoredEndpointResponse({
        body: "x",
        headers: [["content-type", "application/json"], ["only-name"]] as unknown as [
          string,
          string,
        ][],
        status: 200,
      });
    }).toThrow("[name, value] pairs");
    expect(() => {
      assertStoredEndpointResponse({
        body: "x",
        headers: [["name", "value", "extra"]] as unknown as [string, string][],
        status: 200,
      });
    }).toThrow("[name, value] pairs");
    expect(() => {
      assertStoredEndpointResponse({
        body: "x",
        headers: [[1, "value"]] as unknown as [string, string][],
        status: 200,
      });
    }).toThrow("[name, value] pairs");
  });
});

describe("deferred endpoint idempotency store", () => {
  it("binds the environment store and forwards every operation", async () => {
    const deferred = defineDeferredEndpointIdempotencyStore(
      () => createMemoryEndpointIdempotencyStore(),
      { scope: "process" },
    );
    expect(deferred.store.scope).toBe("process");
    deferred.bind({});
    expect(await deferred.store.claim("key", pending, 0)).toEqual({ kind: "claimed" });
    expect(await deferred.store.peek("key", 0)).toEqual({ ...pending, response: null });
    await deferred.store.complete("key", "claim-1", response, 5000, 10);
    expect((await deferred.store.peek("key", 10))?.response).toEqual(response);
    await deferred.store.release("key", "claim-1");
    expect(await deferred.store.peek("key", 10)).toBeNull();
  });

  it("rejects a resolved store whose scope differs from the declaration", () => {
    const deferred = defineDeferredEndpointIdempotencyStore(
      () => createMemoryEndpointIdempotencyStore(),
      { scope: "shared" },
    );
    expect(() => {
      deferred.bind({});
    }).toThrow('defineDeferredEndpointIdempotencyStore declares scope "shared"');
  });

  it("rejects an undeclared scope naming the declaration", () => {
    expect(() => {
      defineDeferredEndpointIdempotencyStore(() => createMemoryEndpointIdempotencyStore(), {
        scope: "bogus" as unknown as "process",
      });
    }).toThrow("defineDeferredEndpointIdempotencyStore must declare scope");
  });

  it("waits for the underlying store to complete and release", async () => {
    let gate = Promise.withResolvers<undefined>();
    const armGate = (): void => {
      gate = Promise.withResolvers<undefined>();
    };
    const deferred = defineDeferredEndpointIdempotencyStore(
      () => ({
        claim: async () => ({ kind: "claimed" as const }),
        complete: async () => {
          await gate.promise;
        },
        peek: async () => null,
        release: async () => {
          await gate.promise;
        },
        scope: "process" as const,
      }),
      { scope: "process" },
    );
    deferred.bind({});
    armGate();
    let completed = false;
    const completing = deferred.store.complete("key", "claim-1", response, 5000, 10).then(() => {
      completed = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(completed).toBe(false);
    gate.resolve(undefined);
    await completing;
    expect(completed).toBe(true);
    armGate();
    let released = false;
    const releasing = deferred.store.release("key", "claim-1").then(() => {
      released = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(released).toBe(false);
    gate.resolve(undefined);
    await releasing;
    expect(released).toBe(true);
  });
});
