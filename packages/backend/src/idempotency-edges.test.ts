import { describe, expect, it, vi } from "vite-plus/test";
import {
  createDispatcher,
  createMemoryEndpointIdempotencyStore,
  defineEndpoint,
  type Endpoint,
  type EndpointIdempotencyStore,
} from "./index.ts";
import { markWorkersRuntime, resetStoreScopeGuard } from "@kamski-js/core/internal";
import { createMemoryRateLimitStore } from "@kamski-js/stores";
import { v, type Schema } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";

interface Ctx {
  calls: number;
  errors: unknown[];
  store: EndpointIdempotencyStore;
}

function makeCtx(store: EndpointIdempotencyStore = createMemoryEndpointIdempotencyStore()): Ctx {
  return { calls: 0, errors: [], store };
}

function endpointWith(
  handler: (ctx: Ctx) => unknown,
  declaration: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
): Endpoint {
  return defineEndpoint(
    {
      auth: "public",
      idempotency: {
        maxStoredResponseBytes: 65_536,
        principal: () => "user-1",
        retainCompletedMs: 60_000,
        retainPendingMs: 10_000,
        store: (ctx: Ctx) => ctx.store,
        ...declaration,
      },
      input: { body: v.object({ item: v.string() }) },
      method: "POST",
      output: v.object({ id: v.string() }),
      path: "/orders",
      ...extra,
    } as never,
    (async (_input: unknown, ctx: Ctx) => handler(ctx)) as never,
  );
}

function handlerFor(endpoint: Endpoint, ctx: Ctx) {
  return createDispatcher([entryOf(endpoint)], ctx, {
    hooks: {
      onError: (error: unknown) => {
        ctx.errors.push(error);
      },
    },
  });
}

const defaultBody = { item: "tote" };

function tenantRequest(path: string, tenant: string): Request {
  return new Request(`http://localhost${path}`, {
    headers: { "idempotency-key": "key-1", "x-tenant": tenant },
    method: "POST",
  });
}

function post(key = "key-1", body: unknown = defaultBody, path = "/orders"): Request {
  return new Request(`http://localhost${path}`, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", "idempotency-key": key },
    method: "POST",
  });
}

describe("endpoint idempotency retention", () => {
  it("re-executes after the completed retention expires", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(100_000);
    try {
      const ctx = makeCtx(),
        handler = handlerFor(
          endpointWith((c) => {
            c.calls += 1;
            return { id: `order-${c.calls}` };
          }),
          ctx,
        );
      await handler(post());
      now.mockReturnValue(159_999);
      expect((await handler(post())).headers.get("idempotency-replayed")).toBe("true");
      now.mockReturnValue(160_000);
      const again = await handler(post());
      expect(again.headers.get("idempotency-replayed")).toBeNull();
      expect(await again.json()).toEqual({ id: "order-2" });
      expect(ctx.calls).toBe(2);
    } finally {
      now.mockRestore();
    }
  });

  it("keeps no replay when retainCompletedMs is zero", async () => {
    const ctx = makeCtx(),
      handler = handlerFor(
        endpointWith(
          (c) => {
            c.calls += 1;
            return { id: `order-${c.calls}` };
          },
          { retainCompletedMs: 0 },
        ),
        ctx,
      );
    await handler(post());
    expect(await (await handler(post())).json()).toEqual({ id: "order-2" });
  });

  it("lets a duplicate claim after the pending retention expires while the first still runs", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(100_000);
    try {
      const ctx = makeCtx();
      const gateState: { release(): void } = { release: () => {} },
        gate = new Promise<void>((resolve) => {
          gateState.release = resolve;
        });
      const handler = handlerFor(
          endpointWith(async (c) => {
            c.calls += 1;
            await gate;
            return { id: `order-${c.calls}` };
          }),
          ctx,
        ),
        first = handler(post());
      await vi.waitFor(() => {
        expect(ctx.calls).toBe(1);
      });
      now.mockReturnValue(110_000);
      const second = handler(post());
      await vi.waitFor(() => {
        expect(ctx.calls).toBe(2);
      });
      gateState.release();
      expect((await first).status).toBe(200);
      expect((await second).status).toBe(200);
    } finally {
      now.mockRestore();
    }
  });

  it("does not store a response larger than the declared cap", async () => {
    const ctx = makeCtx(),
      handler = handlerFor(
        endpointWith(
          (c) => {
            c.calls += 1;
            return { id: `order-${c.calls}` };
          },
          { maxStoredResponseBytes: 10 },
        ),
        ctx,
      );
    await handler(post());
    expect(await (await handler(post())).json()).toEqual({ id: "order-2" });
    const exact = handlerFor(
      endpointWith(
        (c) => {
          c.calls += 1;
          return { id: "x" };
        },
        { maxStoredResponseBytes: 10 },
      ),
      ctx,
    );
    await exact(post("key-2"));
    expect((await exact(post("key-2"))).headers.get("idempotency-replayed")).toBe("true");
  });
});

describe("endpoint idempotency with rate limits", () => {
  it("replays without consuming the rate limit and never stores a 429 denial", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(100_000);
    try {
      const ctx = makeCtx(),
        handler = handlerFor(
          endpointWith(
            (c) => {
              c.calls += 1;
              return { id: `order-${c.calls}` };
            },
            {},
            {
              rateLimits: [
                {
                  key: () => "account",
                  limit: 1,
                  store: createMemoryRateLimitStore(),
                  windowSeconds: 60,
                },
              ],
            },
          ),
          ctx,
        );
      expect((await handler(post("key-1"))).status).toBe(200);
      const replay = await handler(post("key-1"));
      expect(replay.status).toBe(200);
      expect(replay.headers.get("idempotency-replayed")).toBe("true");
      const denied = await handler(post("key-2"));
      expect(denied.status).toBe(429);
      now.mockReturnValue(161_000);
      const retried = await handler(post("key-2"));
      expect(retried.status).toBe(200);
      expect(await retried.json()).toEqual({ id: "order-2" });
      expect(ctx.calls).toBe(2);
    } finally {
      now.mockRestore();
    }
  });
});

describe("endpoint idempotency store failures", () => {
  it("refuses to execute when the claim cannot be recorded", async () => {
    const failing: EndpointIdempotencyStore = {
      ...createMemoryEndpointIdempotencyStore(),
      claim: async () => {
        throw new Error("store unavailable");
      },
    };
    const ctx = makeCtx(failing),
      handler = handlerFor(
        endpointWith((c) => {
          c.calls += 1;
          return { id: "order-1" };
        }),
        ctx,
      );
    expect((await handler(post())).status).toBe(500);
    expect(ctx.calls).toBe(0);
    expect(ctx.errors).toHaveLength(1);
  });

  it("returns the response and reports when completion cannot be recorded", async () => {
    const failing: EndpointIdempotencyStore = {
      ...createMemoryEndpointIdempotencyStore(),
      complete: async () => {
        throw new Error("store unavailable");
      },
    };
    const ctx = makeCtx(failing),
      handler = handlerFor(
        endpointWith((c) => {
          c.calls += 1;
          return { id: "order-1" };
        }),
        ctx,
      );
    const response = await handler(post());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "order-1" });
    expect(ctx.errors).toHaveLength(1);
  });

  it("reports a failed release after the handler throws", async () => {
    const failing: EndpointIdempotencyStore = {
      ...createMemoryEndpointIdempotencyStore(),
      release: async () => {
        throw new Error("store unavailable");
      },
    };
    const ctx = makeCtx(failing),
      handler = handlerFor(
        endpointWith(() => {
          throw new Error("handler failed");
        }),
        ctx,
      );
    expect((await handler(post())).status).toBe(500);
    expect(ctx.errors).toHaveLength(2);
  });

  it("rejects a ctx store that does not resolve to the contract", async () => {
    const ctx = makeCtx(),
      handler = handlerFor(
        endpointWith(() => ({ id: "order-1" }), { store: () => ({}) }),
        ctx,
      );
    expect((await handler(post())).status).toBe(500);
    expect(String(ctx.errors[0])).toContain("idempotency.store must resolve");
  });

  it("rejects an invalid principal identity", async () => {
    for (const principal of [() => "", () => 42, () => "p".repeat(513)]) {
      const ctx = makeCtx(),
        handler = handlerFor(
          endpointWith(() => ({ id: "order-1" }), { principal }),
          ctx,
        );
      expect((await handler(post())).status).toBe(500);
      expect(String(ctx.errors[0])).toContain("idempotency.principal returned");
    }
  });

  it("refuses a process scope store once the workers runtime is marked", () => {
    try {
      resetStoreScopeGuard();
      markWorkersRuntime();
      expect(() =>
        endpointWith(() => ({ id: "order-1" }), {
          store: createMemoryEndpointIdempotencyStore(),
        }),
      ).toThrow('endpoint idempotency store with scope "process"');
    } finally {
      resetStoreScopeGuard();
    }
  });
});

describe("endpoint idempotency store declaration", () => {
  it("accepts a store object directly instead of a ctx function", async () => {
    const ctx = makeCtx(),
      handler = handlerFor(
        endpointWith(
          (c) => {
            c.calls += 1;
            return { id: "order-1" };
          },
          { store: ctx.store },
        ),
        ctx,
      );
    expect((await handler(post())).status).toBe(200);
    const replay = await handler(post());
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(ctx.calls).toBe(1);
  });
});

describe("endpoint idempotency fingerprint", () => {
  it("covers params, query, and declared headers", async () => {
    const ctx = makeCtx(),
      endpoint = defineEndpoint(
        {
          auth: "public",
          idempotency: {
            maxStoredResponseBytes: 65_536,
            principal: () => "user-1",
            retainCompletedMs: 60_000,
            retainPendingMs: 10_000,
            store: (c: Ctx) => c.store,
          },
          input: {
            headers: v.object({ "x-tenant": v.string() }),
            params: v.object({ shop: v.string() }),
            query: v.object({ mode: v.string() }),
          },
          method: "POST",
          output: v.object({ id: v.string() }),
          path: "/shops/[shop]/orders",
        } as never,
        (async (_input: unknown, c: Ctx) => {
          c.calls += 1;
          return { id: "order-1" };
        }) as never,
      ),
      handler = handlerFor(endpoint, ctx);
    expect((await handler(tenantRequest("/shops/a/orders?mode=fast", "t1"))).status).toBe(200);
    expect(
      (await handler(tenantRequest("/shops/a/orders?mode=fast", "t1"))).headers.get(
        "idempotency-replayed",
      ),
    ).toBe("true");
    expect((await handler(tenantRequest("/shops/b/orders?mode=fast", "t1"))).status).toBe(422);
    expect((await handler(tenantRequest("/shops/a/orders?mode=slow", "t1"))).status).toBe(422);
    expect((await handler(tenantRequest("/shops/a/orders?mode=fast", "t2"))).status).toBe(422);
    expect(ctx.calls).toBe(1);
  });

  it("encodes validated values canonically and refuses unencodable ones", async () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const cases: { ok: boolean; value: unknown }[] = [
      { ok: true, value: null },
      { ok: true, value: undefined },
      { ok: true, value: true },
      { ok: true, value: false },
      { ok: true, value: [1, , "x"] },
      { ok: true, value: -0 },
      { ok: true, value: "text" },
      { ok: true, value: 10n },
      { ok: true, value: new Date("2026-12-26T00:00:00.000Z") },
      { ok: true, value: [1, undefined, "x"] },
      { ok: true, value: { b: 1, a: undefined } },
      { ok: true, value: Object.assign(Object.create(null) as object, { a: 1 }) },
      { ok: false, value: Number.NaN },
      { ok: false, value: Number.POSITIVE_INFINITY },
      { ok: false, value: new Date("not a date") },
      { ok: false, value: () => 1 },
      { ok: false, value: Symbol("s") },
      { ok: false, value: circular },
      { ok: false, value: new Map() },
    ];
    for (const { ok, value } of cases) {
      const ctx = makeCtx(),
        base = v.object({ item: v.string() }),
        schema: Schema<unknown> = {
          ...base,
          run: () => ({ ok: true, value }),
          runAt: () => ({ ok: true, value }),
        },
        handler = handlerFor(
          endpointWith(() => ({ id: "order-1" }), {}, { input: { body: schema } }),
          ctx,
        ),
        response = await handler(post());
      expect(response.status).toBe(ok ? 200 : 500);
      if (!ok) {
        expect(String(ctx.errors[0])).toContain("idempotency fingerprint cannot encode");
      }
    }
  });
});
