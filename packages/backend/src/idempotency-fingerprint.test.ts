import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  createMemoryEndpointIdempotencyStore,
  defineEndpoint,
  type Endpoint,
  type EndpointIdempotencyStore,
} from "./index.ts";
import { v, type Schema } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";

interface Ctx {
  calls: number;
  errors: unknown[];
  store: EndpointIdempotencyStore;
}

function makeCtx(): Ctx {
  return { calls: 0, errors: [], store: createMemoryEndpointIdempotencyStore() };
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
      invalidates: [],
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

function tenantRequest(path: string, tenant: string): Request {
  return new Request(`http://localhost${path}`, {
    headers: { "idempotency-key": "key-1", "x-tenant": tenant },
    method: "POST",
  });
}

function post(): Request {
  return new Request("http://localhost/orders", {
    body: JSON.stringify({ item: "tote" }),
    headers: { "content-type": "application/json", "idempotency-key": "key-1" },
    method: "POST",
  });
}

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
          invalidates: [],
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
    const sparse: unknown[] = [1, undefined, "x"];
    Reflect.deleteProperty(sparse, 1);
    const cases: { ok: boolean; value: unknown }[] = [
      { ok: true, value: null },
      { ok: true, value: undefined },
      { ok: true, value: true },
      { ok: true, value: false },
      { ok: true, value: -0 },
      { ok: true, value: "text" },
      { ok: true, value: 10n },
      { ok: true, value: new Date("2026-12-26T00:00:00.000Z") },
      { ok: true, value: [1, undefined, "x"] },
      { ok: true, value: sparse },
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
