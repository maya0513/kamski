import { describe, expect, it } from "vite-plus/test";
import { createD1EndpointIdempotencyStore, createD1SessionStore } from "./d1.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { fakeKv } from "./fake-kv.test-helpers.ts";
import {
  assertSessionStore,
  createMemoryMailOutboxStore,
  createMemoryObjectStore,
  createMemoryRateLimitStore,
  createMemorySessionStore,
  defineDeferredRateLimitStore,
} from "./index.ts";
import { decodeCachedPageRow } from "./internal.ts";
import { createKvPageCacheStore } from "./kv.ts";
import { createR2ObjectStore } from "./r2.ts";

describe("store error contract: absence and failure stay separate", () => {
  it("answers absence as an empty result and backend failure as an error", async () => {
    const memory = createMemorySessionStore<{ userId: string }>();
    await expect(memory.get("missing")).resolves.toBeUndefined();

    const compat = createD1Compat();
    try {
      const failing = createD1SessionStore<{ userId: string }>({
        batch: async () => {
          throw new Error("d1 unavailable");
        },
        prepare: (sql: string) => compat.db.prepare(sql),
      });
      await expect(failing.get("missing")).rejects.toThrow("d1 unavailable");
    } finally {
      compat.close();
    }
  });

  it("answers a corrupt stored record as an error, never as absence", async () => {
    const compat = createD1Compat();
    try {
      const store = createD1EndpointIdempotencyStore(compat.db);
      await store.claim("k", { expiresAt: 9000, fingerprint: "fp", id: "claim-1" }, 0);
      compat.raw
        .prepare(
          "UPDATE endpoint_idempotency_keys SET response_status = 200, response_headers = 'not json', response_body = 'x' WHERE key = 'k'",
        )
        .run();
      await expect(store.peek("k", 0)).rejects.toThrow("record is corrupted");
      await expect(store.peek("absent", 0)).resolves.toBeNull();
    } finally {
      compat.close();
    }
  });

  it("keeps the page cache exception: an unreadable entry is a miss and is removed", async () => {
    const { entries, kv } = fakeKv(),
      store = createKvPageCacheStore(kv);
    entries.set("page-cache:entry:broken", { expirationTtl: undefined, value: "{not json" });
    await expect(store.get("broken")).resolves.toBeUndefined();
    expect(entries.has("page-cache:entry:broken")).toBe(false);
  });

  it("names the argument, the cause, and the fix for invalid arguments", async () => {
    const limiter = createMemoryRateLimitStore();
    await expect(limiter.consume("", { limit: 1, now: 0, windowMs: 1000 })).rejects.toThrow(
      "rate limit store key must be a non-empty string of at most 1024 characters",
    );
    const objects = createMemoryObjectStore();
    await expect(objects.put("../escape", "x")).rejects.toThrow(
      'object key must be a relative path without empty, "." or ".." segments',
    );
    const outbox = createMemoryMailOutboxStore();
    await expect(outbox.claimDue(0, 0, 1000)).rejects.toThrow(
      "mail outbox claim limit must be a positive integer",
    );
    expect(() => createMemorySessionStore({ maxEntries: 0 })).toThrow(
      "memory session store maxEntries must be a positive integer",
    );
    await expect(
      limiter.consume("k", { limit: "1" as never, now: 0, windowMs: 1000 }),
    ).rejects.toThrow(TypeError);
    expect(decodeCachedPageRow("{not json", Date.now() + 1000)).toBeUndefined();
  });

  it("rejects a store without a scope declaration and names both scopes on a mismatch", () => {
    const { scope: _scope, ...undeclared } = createMemorySessionStore();
    expect(() => assertSessionStore(undeclared, "session manager store")).toThrow(
      'declaring scope "process", "host", or "shared"',
    );
    const deferred = defineDeferredRateLimitStore(() => createMemoryRateLimitStore(), {
      scope: "shared",
    });
    expect(() => {
      deferred.bind({});
    }).toThrow(
      'defineDeferredRateLimitStore declares scope "shared" but the store it resolves to declares scope "process"',
    );
  });

  it("isolates stored values from retained references", async () => {
    const sessions = createMemorySessionStore<{ roles: string[] }>(),
      data = { roles: ["admin"] };
    await sessions.set("a", data);
    data.roles.push("editor");
    const entry = await sessions.get("a");
    expect(entry?.data).toEqual({ roles: ["admin"] });
    entry?.data.roles.push("viewer");
    await expect(sessions.get("a")).resolves.toMatchObject({ data: { roles: ["admin"] } });

    const objects = createMemoryObjectStore(),
      bytes = new Uint8Array([1, 2, 3]);
    await objects.put("a.bin", bytes);
    bytes[0] = 9;
    const got = await objects.get("a.bin");
    await expect(got?.bytes()).resolves.toEqual(new Uint8Array([1, 2, 3]));
    const read = await got?.bytes();
    if (read !== undefined) {
      read[0] = 9;
    }
    await expect((await objects.get("a.bin"))?.bytes()).resolves.toEqual(new Uint8Array([1, 2, 3]));
    await objects.put("stream.txt", new Response("streamed").body as ReadableStream<Uint8Array>);
    await expect((await objects.get("stream.txt"))?.text?.()).resolves.toBe("streamed");

    const r2 = createR2ObjectStore({
      delete: async () => {},
      get: async () => null,
      head: async () => ({
        etag: "etag-1",
        key: "bare.txt",
        size: 4,
        uploaded: new Date("2026-01-02T03:04:05.000Z"),
      }),
      list: async () => ({ objects: [], truncated: false }),
      put: async () => null,
    });
    await expect(r2.head("bare.txt")).resolves.toMatchObject({
      contentType: "application/octet-stream",
      etag: "etag-1",
      lastModified: "2026-01-02T03:04:05.000Z",
      metadata: {},
      size: 4,
    });
  });
});
