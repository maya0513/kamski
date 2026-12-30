import { describe, expect, it, vi } from "vite-plus/test";
import { createMemoryRateLimitStore, type RateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import {
  createDispatcher,
  createMemoryEndpointIdempotencyStore,
  defineEndpoint,
  type EndpointIdempotencyStore,
} from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

interface Harness {
  calls: number;
  claims: number;
  consumes: number;
  handler(request: Request): Promise<Response>;
}

function deferred(): { promise: Promise<void>; release(): void } {
  const state: { release(): void } = { release: () => undefined };
  const promise = new Promise<void>((resolve) => {
    state.release = resolve;
  });
  return {
    promise,
    release: () => {
      state.release();
    },
  };
}

function harness(options: { limit: number; onConsume?(count: number): Promise<void> }): Harness {
  const state: Harness = {
    calls: 0,
    claims: 0,
    consumes: 0,
    handler: async () => new Response(null, { status: 500 }),
  };
  const idempotencyBase = createMemoryEndpointIdempotencyStore();
  const idempotencyStore: EndpointIdempotencyStore = {
    ...idempotencyBase,
    async claim(key, record, now) {
      state.claims += 1;
      return idempotencyBase.claim(key, record, now);
    },
  };
  const rateBase = createMemoryRateLimitStore();
  const rateStore: RateLimitStore = {
    ...rateBase,
    consume: async (key, window) => {
      state.consumes += 1;
      const decision = await rateBase.consume(key, window);
      await options.onConsume?.(state.consumes);
      return decision;
    },
  };
  const endpoint = defineEndpoint(
    {
      auth: "public",
      idempotency: {
        maxStoredResponseBytes: 65_536,
        principal: () => "user-1",
        retainCompletedMs: 60_000,
        retainPendingMs: 10_000,
        store: idempotencyStore,
      },
      input: { body: v.object({ item: v.string() }) },
      invalidates: [],
      method: "POST",
      output: v.object({ id: v.string() }),
      path: "/orders",
      rateLimits: [
        { key: () => "account", limit: options.limit, store: rateStore, windowSeconds: 60 },
      ],
    } as never,
    (async () => {
      state.calls += 1;
      return { id: `order-${state.calls}` };
    }) as never,
  );
  state.handler = createDispatcher([entryOf(endpoint)], {});
  return state;
}

function post(key: string): Request {
  return new Request("http://localhost/orders", {
    body: JSON.stringify({ item: "tote" }),
    headers: { "content-type": "application/json", "idempotency-key": key },
    method: "POST",
  });
}

describe("idempotency claim and rate limit gate order", () => {
  it("does not claim when the rate limit gate denies", async () => {
    const state = harness({ limit: 1 });
    expect((await state.handler(post("key-1"))).status).toBe(200);
    expect(state.claims).toBe(1);
    const denied = await state.handler(post("key-2"));
    expect(denied.status).toBe(429);
    expect(state.claims).toBe(1);
    expect(state.calls).toBe(1);
  });

  it("answers a duplicate held at the gate with the gate denial, not 409", async () => {
    const gate = deferred();
    const state = harness({
      limit: 1,
      onConsume: async (count) => {
        if (count === 1) {
          await gate.promise;
        }
      },
    });
    const first = state.handler(post("key-1"));
    await vi.waitFor(() => {
      expect(state.consumes).toBe(1);
    });
    const duplicate = await state.handler(post("key-1"));
    expect(duplicate.status).toBe(429);
    expect(state.claims).toBe(0);
    expect(state.calls).toBe(0);
    gate.release();
    expect((await first).status).toBe(200);
    expect(state.claims).toBe(1);
    expect(state.calls).toBe(1);
  });

  it("consumes the requests limit for both duplicates that pass the gate", async () => {
    const gate = deferred();
    const state = harness({
      limit: 2,
      onConsume: async (count) => {
        if (count <= 2) {
          await gate.promise;
        }
      },
    });
    const first = state.handler(post("key-1"));
    const second = state.handler(post("key-1"));
    await vi.waitFor(() => {
      expect(state.consumes).toBe(2);
    });
    gate.release();
    const statuses = [(await first).status, (await second).status].toSorted((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    expect(state.calls).toBe(1);
    expect(state.consumes).toBe(2);
    expect((await state.handler(post("key-2"))).status).toBe(429);
    expect(state.calls).toBe(1);
  });
});
