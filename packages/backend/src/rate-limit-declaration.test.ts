import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  defineEndpoint,
  defineRequirement,
  sse,
  type Endpoint,
} from "./index.ts";
import { createMemoryRateLimitStore, type RateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";

const base = {
  auth: "public" as const,
  method: "GET" as const,
  output: v.object({ ok: v.boolean() }),
  path: "/checked",
};

async function okHandler(): Promise<{ ok: boolean }> {
  return { ok: true };
}

const valid = {
  key: "ip" as const,
  limit: 5,
  store: createMemoryRateLimitStore(),
  windowSeconds: 60,
};

async function* ticks(): AsyncGenerator<{ data: { at: number }; event: "tick" }> {
  yield { data: { at: 1 }, event: "tick" as const };
}

function endpointWith(rateLimit: unknown): Endpoint {
  return defineEndpoint({ ...base, rateLimit } as never, okHandler);
}

describe("rateLimit declaration checks", () => {
  it("rejects malformed declarations", () => {
    const declare = endpointWith;
    expect(() => declare("fast")).toThrow("declares rateLimit as a non-object");
    expect(() => declare({ ...valid, windowSecond: 60 })).toThrow(
      'declares rateLimit with an unknown field "windowSecond"',
    );
    expect(() => declare({ ...valid, limit: 0 })).toThrow("rateLimit.limit 0");
    expect(() => declare({ ...valid, limit: 1.5 })).toThrow("rateLimit.limit 1.5");
    expect(() => declare({ ...valid, windowSeconds: 0 })).toThrow("rateLimit.windowSeconds 0");
    expect(() => declare({ ...valid, windowSeconds: Number.NaN })).toThrow(
      "rateLimit.windowSeconds NaN",
    );
    expect(() => declare({ ...valid, key: "cookie" })).toThrow("rateLimit.key outside");
    expect(() => declare({ ...valid, count: "errors" })).toThrow("rateLimit.count outside");
    expect(() => declare({ ...valid, count: "failures", resetOnSuccess: "yes" })).toThrow(
      "rateLimit.resetOnSuccess as a non-boolean",
    );
    expect(() => declare({ ...valid, resetOnSuccess: true })).toThrow("resetOnSuccess belongs to");
    expect(() => declare({ ...valid, store: {} })).toThrow("rateLimit.store outside");
    expect(() => declare({ ...valid, store: undefined })).toThrow("rateLimit.store outside");
  });

  it("rejects a second 429 declaration, an sse rate limit, and a session key without a session", () => {
    expect(() =>
      defineEndpoint(
        {
          ...base,
          errors: { 429: v.object({ error: v.string() }) },
          rateLimit: valid,
        },
        okHandler,
      ),
    ).toThrow("declares both rateLimit and a 429 error response");
    const tickSchema = v.object({ at: v.number() });
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: sse({ tick: tickSchema }),
          path: "/stream",
          rateLimit: valid,
        } as never,
        ticks,
      ),
    ).toThrow("rateLimit beside sse events");
    expect(() =>
      defineEndpoint({ ...base, rateLimit: { ...valid, key: "session" as const } }, okHandler),
    ).toThrow('rateLimit key "session" without a session requirement');
  });

  it("answers 500 when the key or store resolution breaks the contract", async () => {
    const emptyKey = createDispatcher([entryOf(endpointWith({ ...valid, key: () => "" }))], {});
    expect((await emptyKey(new Request("http://localhost/checked"))).status).toBe(500);
    const longKey = createDispatcher(
      [entryOf(endpointWith({ ...valid, key: () => "x".repeat(513) }))],
      {},
    );
    expect((await longKey(new Request("http://localhost/checked"))).status).toBe(500);
    const badStore = createDispatcher(
      [entryOf(endpointWith({ ...valid, key: () => "a", store: () => ({}) }))],
      {},
    );
    expect((await badStore(new Request("http://localhost/checked"))).status).toBe(500);
    const malformed: RateLimitStore = {
      consume: async () => ({ allowed: true }) as never,
      peek: async () => ({ allowed: true }) as never,
      record: async () => {},
      reset: async () => {},
    };
    const malformedHandler = createDispatcher(
      [entryOf(endpointWith({ ...valid, key: () => "a", store: malformed }))],
      {},
    );
    expect((await malformedHandler(new Request("http://localhost/checked"))).status).toBe(500);
    const throwing: RateLimitStore = {
      consume: async () => {
        throw new Error("store unavailable");
      },
      peek: async () => {
        throw new Error("store unavailable");
      },
      record: async () => {},
      reset: async () => {},
    };
    const forgedSession = Object.freeze({
        ...defineRequirement("session", async () => ({ ok: true as const, value: {} })),
        kamskiKind: "session" as const,
      }),
      forgedEndpoint = defineEndpoint(
        {
          auth: { requires: [forgedSession] },
          method: "GET",
          output: base.output,
          path: "/forged",
          rateLimit: { ...valid, key: "session" as const },
        },
        okHandler,
      ),
      forgedHandler = createDispatcher([entryOf(forgedEndpoint)], {});
    expect((await forgedHandler(new Request("http://localhost/forged"))).status).toBe(500);
    const throwingHandler = createDispatcher(
      [entryOf(endpointWith({ ...valid, key: () => "a", store: throwing }))],
      {},
    );
    expect((await throwingHandler(new Request("http://localhost/checked"))).status).toBe(500);
  });
});
