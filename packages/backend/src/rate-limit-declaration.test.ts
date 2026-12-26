import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  defineEndpoint,
  defineRequirement,
  sse,
  type Endpoint,
} from "./index.ts";
import { markWorkersRuntime, resetStoreScopeGuard } from "@kamski-js/core/internal";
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

const validBase = {
  limit: 5,
  store: createMemoryRateLimitStore(),
  windowSeconds: 60,
};

const valid = { ...validBase, key: "ip" as const, onMissingIp: "reject" as const };

async function* ticks(): AsyncGenerator<{ data: { at: number }; event: "tick" }> {
  yield { data: { at: 1 }, event: "tick" as const };
}

function endpointWith(rateLimits: unknown): Endpoint {
  return defineEndpoint({ ...base, rateLimits } as never, okHandler);
}

function declare(declaration: unknown): Endpoint {
  return endpointWith([declaration]);
}

describe("rateLimits declaration checks", () => {
  it("rejects malformed declarations", () => {
    expect(() => endpointWith("fast")).toThrow("declares rateLimits as a non-array");
    const { scope: _scope, ...undeclaredStore } = createMemoryRateLimitStore();
    expect(() => declare({ ...valid, store: undeclaredStore })).toThrow(
      'declares rateLimits[0].store outside a rate limit store declaring scope "process", "host", or "shared"',
    );
    expect(() => endpointWith(valid)).toThrow("declares rateLimits as a non-array");
    expect(() => endpointWith([])).toThrow("declares rateLimits as an empty array");
    expect(() => defineEndpoint({ ...base, rateLimit: valid } as never, okHandler)).toThrow(
      "declares rateLimit: declare rateLimits as an array",
    );
    expect(() => declare("fast")).toThrow("declares rateLimits[0] as a non-object");
    expect(() => declare({ ...valid, windowSecond: 60 })).toThrow(
      'declares rateLimits[0] with an unknown field "windowSecond"',
    );
    expect(() => declare({ ...valid, limit: 0 })).toThrow("rateLimits[0].limit 0");
    expect(() => declare({ ...valid, limit: 1.5 })).toThrow("rateLimits[0].limit 1.5");
    expect(() => declare({ ...valid, windowSeconds: 0 })).toThrow("rateLimits[0].windowSeconds 0");
    expect(() => declare({ ...valid, windowSeconds: Number.NaN })).toThrow(
      "rateLimits[0].windowSeconds NaN",
    );
    expect(() => declare({ ...valid, key: "cookie" })).toThrow("rateLimits[0].key outside");
    expect(() => declare({ ...valid, count: "errors" })).toThrow("rateLimits[0].count outside");
    expect(() => declare({ ...valid, count: "failures", resetOnSuccess: "yes" })).toThrow(
      "rateLimits[0].resetOnSuccess as a non-boolean",
    );
    expect(() => declare({ ...valid, resetOnSuccess: true })).toThrow("resetOnSuccess belongs to");
    expect(() => declare({ ...valid, store: {} })).toThrow("rateLimits[0].store outside");
    expect(() => declare({ ...valid, store: undefined })).toThrow("rateLimits[0].store outside");
    expect(() => declare({ ...valid, onMissingIp: undefined })).toThrow(
      'with key "ip" without onMissingIp',
    );
    expect(() => declare({ ...valid, onMissingIp: "skip" })).toThrow(
      'rateLimits[0].onMissingIp outside "reject" and "shared"',
    );
    expect(() => declare({ ...valid, onMissingIp: 42 })).toThrow(
      'rateLimits[0].onMissingIp outside "reject" and "shared"',
    );
    expect(() => declare({ ...valid, key: () => "fixed" })).toThrow(
      "rateLimits[0].onMissingIp beside a key that is not",
    );
  });

  it("rejects a second 429 declaration, an sse rate limit, and a session key without a session", () => {
    expect(() =>
      defineEndpoint(
        {
          ...base,
          errors: { 429: v.object({ error: v.string() }) },
          rateLimits: [valid],
        },
        okHandler,
      ),
    ).toThrow("declares both rateLimits and a 429 error response");
    const tickSchema = v.object({ at: v.number() });
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: sse({ tick: tickSchema }),
          path: "/stream",
          rateLimits: [valid],
        } as never,
        ticks,
      ),
    ).toThrow("rateLimits beside sse events");
    expect(() =>
      defineEndpoint(
        { ...base, rateLimits: [{ ...validBase, key: "session" as const }] },
        okHandler,
      ),
    ).toThrow('rateLimits[0] key "session" without a session requirement');
  });

  it("answers 500 when the key or store resolution breaks the contract", async () => {
    const emptyKey = createDispatcher(
      [entryOf(endpointWith([{ ...validBase, key: () => "" }]))],
      {},
    );
    expect((await emptyKey(new Request("http://localhost/checked"))).status).toBe(500);
    const longKey = createDispatcher(
      [entryOf(endpointWith([{ ...validBase, key: () => "x".repeat(513) }]))],
      {},
    );
    expect((await longKey(new Request("http://localhost/checked"))).status).toBe(500);
    const badStore = createDispatcher(
      [entryOf(endpointWith([{ ...validBase, key: () => "a", store: () => ({}) }]))],
      {},
    );
    expect((await badStore(new Request("http://localhost/checked"))).status).toBe(500);
    const malformed: RateLimitStore = {
      scope: "process",
      consume: async () => ({ allowed: true }) as never,
      peek: async () => ({ allowed: true }) as never,
      record: async () => {},
      reset: async () => {},
    };
    const malformedHandler = createDispatcher(
      [entryOf(endpointWith([{ ...validBase, key: () => "a", store: malformed }]))],
      {},
    );
    expect((await malformedHandler(new Request("http://localhost/checked"))).status).toBe(500);
    const throwing: RateLimitStore = {
      scope: "process",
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
          rateLimits: [{ ...validBase, key: "session" as const }],
        },
        okHandler,
      ),
      forgedHandler = createDispatcher([entryOf(forgedEndpoint)], {});
    expect((await forgedHandler(new Request("http://localhost/forged"))).status).toBe(500);
    const throwingHandler = createDispatcher(
      [entryOf(endpointWith([{ ...validBase, key: () => "a", store: throwing }]))],
      {},
    );
    expect((await throwingHandler(new Request("http://localhost/checked"))).status).toBe(500);
  });
});

describe("rateLimits declaration exact messages", () => {
  it("names each invalid field in full", () => {
    expect(() => declare({ ...valid, limit: "5" })).toThrow(
      "GET /checked declares rateLimits[0].limit 5: the limit is a positive integer",
    );
    expect(() => declare({ ...valid, windowSeconds: "60" })).toThrow(
      "GET /checked declares rateLimits[0].windowSeconds 60: the window is a positive number of seconds",
    );
    expect(() => declare({ ...valid, key: 42 })).toThrow(
      'GET /checked declares rateLimits[0].key outside "ip", "session", and a key function',
    );
    expect(() => declare({ ...valid, count: 42 })).toThrow(
      'GET /checked declares rateLimits[0].count outside "requests" and "failures"',
    );
    expect(() => declare({ ...valid, onMissingIp: 42 })).toThrow(TypeError);
    expect(() => declare({ ...valid, count: "requests", resetOnSuccess: true })).toThrow(
      "resetOnSuccess belongs to",
    );
    expect(() => declare({ ...valid, count: "failures", resetOnSuccess: true })).not.toThrow();
  });
});

describe("workers rate limit store scope guard", () => {
  it("refuses to start a worker whose endpoint rate limit store is process scope", () => {
    resetStoreScopeGuard();
    try {
      declare({ ...valid, store: createMemoryRateLimitStore() });
      expect(() => {
        markWorkersRuntime();
      }).toThrow(
        'this worker cannot start: endpoint GET /checked rateLimits[0] uses a rate limit store with scope "process"',
      );
    } finally {
      resetStoreScopeGuard();
    }
  });

  it("refuses a process scope store resolved from ctx after the worker started", async () => {
    resetStoreScopeGuard();
    try {
      markWorkersRuntime();
      const handler = createDispatcher(
        [
          entryOf(
            endpointWith([
              {
                ...validBase,
                key: () => "a",
                store: () => createMemoryRateLimitStore(),
              },
            ]),
          ),
        ],
        {},
      );
      const response = await handler(new Request("http://localhost/checked"));
      expect(response.status).toBe(500);
    } finally {
      resetStoreScopeGuard();
    }
  });
});
