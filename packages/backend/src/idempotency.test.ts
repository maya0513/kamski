import { describe, expect, it, vi } from "vite-plus/test";
import {
  createDispatcher,
  createMemoryEndpointIdempotencyStore,
  defineEndpoint,
  defineRequirement,
  json,
  noContent,
  type Endpoint,
} from "./index.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";
import { createTestClient } from "./testing.ts";

interface OrderCtx {
  calls: number;
  store: ReturnType<typeof createMemoryEndpointIdempotencyStore>;
}

function makeCtx(): OrderCtx {
  return { calls: 0, store: createMemoryEndpointIdempotencyStore() };
}

function orderEndpoint(
  handler: (ctx: OrderCtx) => unknown,
  extra: Record<string, unknown> = {},
): Endpoint {
  return defineEndpoint(
    {
      auth: "public",
      errors: {
        409: v.object({ error: v.literal("insufficient_stock"), slug: v.string() }),
      },
      idempotency: {
        maxStoredResponseBytes: 65_536,
        principal: () => "user-1",
        retainCompletedMs: 86_400_000,
        retainPendingMs: 60_000,
        store: (ctx: OrderCtx) => ctx.store,
      },
      input: { body: v.object({ item: v.string(), qty: v.number() }) },
      invalidates: [],
      method: "POST",
      output: v.object({ id: v.string() }),
      path: "/orders",
      status: 201,
      ...extra,
    } as never,
    (async (_input: unknown, ctx: OrderCtx) => handler(ctx)) as never,
  );
}

function post(body: unknown, key?: string, path = "/orders"): Request {
  return new Request(`http://localhost${path}`, {
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      ...(key === undefined ? {} : { "idempotency-key": key }),
    },
    method: "POST",
  });
}

const body = { item: "tote", qty: 1 };

function asUser(user: string): Request {
  const request = post(body, "shared-key");
  request.headers.set("x-user", user);
  return request;
}

function deleteOrder(): Request {
  return new Request("http://localhost/orders/order-1", {
    headers: { "idempotency-key": "key-1" },
    method: "DELETE",
  });
}

describe("endpoint idempotency dispatch", () => {
  it("replays the completed response for the same key and payload", async () => {
    const ctx = makeCtx(),
      endpoint = orderEndpoint((c) => {
        c.calls += 1;
        return { id: `order-${c.calls}` };
      }),
      handler = createDispatcher([entryOf(endpoint)], ctx);
    const first = await handler(post(body, "key-1"));
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotency-replayed")).toBeNull();
    expect(await first.json()).toEqual({ id: "order-1" });
    const replay = await handler(post({ qty: 1, item: "tote" }, "key-1"));
    expect(replay.status).toBe(201);
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(await replay.json()).toEqual({ id: "order-1" });
    expect(ctx.calls).toBe(1);
    const otherKey = await handler(post(body, "key-2"));
    expect(await otherKey.json()).toEqual({ id: "order-2" });
    expect(ctx.calls).toBe(2);
  });

  it("requires a well-formed key", async () => {
    const ctx = makeCtx(),
      handler = createDispatcher([entryOf(orderEndpoint(() => ({ id: "order-1" })))], ctx);
    const missing = await handler(post(body));
    expect(missing.status).toBe(400);
    expect(missing.headers.get("x-kamski-declared-error")).toBe("1");
    expect(await missing.json()).toEqual({ error: "idempotency_key_required" });
    const empty = await handler(post(body, ""));
    expect(await empty.json()).toEqual({ error: "idempotency_key_required" });
    for (const key of ["has space", "k".repeat(513), "tab\tkey"]) {
      const invalid = await handler(post(body, key));
      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toEqual({ error: "idempotency_key_invalid" });
    }
    expect(ctx.calls).toBe(0);
  });

  it("rejects a reused key with a different payload", async () => {
    const ctx = makeCtx(),
      handler = createDispatcher(
        [
          entryOf(
            orderEndpoint((c) => {
              c.calls += 1;
              return { id: "order-1" };
            }),
          ),
        ],
        ctx,
      );
    await handler(post(body, "key-1"));
    const mismatch = await handler(post({ item: "tote", qty: 2 }, "key-1"));
    expect(mismatch.status).toBe(422);
    expect(mismatch.headers.get("x-kamski-declared-error")).toBe("1");
    expect(await mismatch.json()).toEqual({ error: "idempotency_key_reused" });
    expect(ctx.calls).toBe(1);
  });

  it("answers 409 while the first request is in progress, then replays", async () => {
    const ctx = makeCtx();
    const gateState: { release(): void } = { release: () => {} },
      gate = new Promise<void>((resolve) => {
        gateState.release = resolve;
      });
    const endpoint = orderEndpoint(async (c) => {
        c.calls += 1;
        await gate;
        return { id: "order-1" };
      }),
      handler = createDispatcher([entryOf(endpoint)], ctx),
      first = handler(post(body, "key-1"));
    await vi.waitFor(() => {
      expect(ctx.calls).toBe(1);
    });
    const concurrent = await handler(post(body, "key-1"));
    expect(concurrent.status).toBe(409);
    expect(await concurrent.json()).toEqual({ error: "idempotency_in_progress" });
    const concurrentMismatch = await handler(post({ item: "cap", qty: 1 }, "key-1"));
    expect(concurrentMismatch.status).toBe(422);
    gateState.release();
    expect((await first).status).toBe(201);
    const replay = await handler(post(body, "key-1"));
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(ctx.calls).toBe(1);
  });

  it("scopes the key to the authenticated principal", async () => {
    const ctx = makeCtx(),
      userRequirement = defineRequirement("user", (request: Request) => {
        const user = request.headers.get("x-user");
        return user === null
          ? { ok: false as const, response: json(401, { error: "unauthorized" }) }
          : { ok: true as const, value: { userId: user } };
      }),
      endpoint = defineEndpoint(
        {
          auth: { requires: [userRequirement] },
          idempotency: {
            maxStoredResponseBytes: 65_536,
            principal: (_input: unknown, _ctx: OrderCtx, [user]: [{ userId: string }]): string =>
              user.userId,
            retainCompletedMs: 86_400_000,
            retainPendingMs: 60_000,
            store: (c: OrderCtx) => c.store,
          },
          input: { body: v.object({ item: v.string(), qty: v.number() }) },
          invalidates: [],
          method: "POST",
          output: v.object({ id: v.string() }),
          path: "/orders",
          status: 201,
        } as never,
        (async (_input: unknown, c: OrderCtx) => {
          c.calls += 1;
          return { id: `order-${c.calls}` };
        }) as never,
      ),
      handler = createDispatcher([entryOf(endpoint)], ctx);
    expect(await (await handler(asUser("mina"))).json()).toEqual({ id: "order-1" });
    expect(await (await handler(asUser("ren"))).json()).toEqual({ id: "order-2" });
    const replay = await handler(asUser("mina"));
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(await replay.json()).toEqual({ id: "order-1" });
    expect(ctx.calls).toBe(2);
  });
});

describe("endpoint idempotency stored responses", () => {
  it("stores and replays a declared error response", async () => {
    const ctx = makeCtx(),
      handler = createDispatcher(
        [
          entryOf(
            orderEndpoint((c) => {
              c.calls += 1;
              return json(409, { error: "insufficient_stock", slug: "tote" });
            }),
          ),
        ],
        ctx,
      );
    const first = await handler(post(body, "key-1"));
    expect(first.status).toBe(409);
    expect(await first.json()).toEqual({ error: "insufficient_stock", slug: "tote" });
    const replay = await handler(post(body, "key-1"));
    expect(replay.status).toBe(409);
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(replay.headers.get("x-kamski-declared-error")).toBe("1");
    expect(await replay.json()).toEqual({ error: "insufficient_stock", slug: "tote" });
    expect(ctx.calls).toBe(1);
  });

  it("releases the claim when the handler throws or answers an undeclared shape", async () => {
    const ctx = makeCtx();
    let attempt = 0;
    const handler = createDispatcher(
      [
        entryOf(
          orderEndpoint(() => {
            attempt += 1;
            if (attempt === 1) {
              throw new Error("database unavailable");
            }
            if (attempt === 2) {
              return { wrong: true };
            }
            return { id: "order-1" };
          }),
        ),
      ],
      ctx,
    );
    expect((await handler(post(body, "key-1"))).status).toBe(500);
    expect((await handler(post(body, "key-1"))).status).toBe(500);
    const third = await handler(post(body, "key-1"));
    expect(third.status).toBe(201);
    expect(await third.json()).toEqual({ id: "order-1" });
    expect(attempt).toBe(3);
  });

  it("does not claim before input validation or authentication", async () => {
    const ctx = makeCtx(),
      handler = createDispatcher(
        [
          entryOf(
            orderEndpoint((c) => {
              c.calls += 1;
              return { id: "order-1" };
            }),
          ),
        ],
        ctx,
      );
    const invalid = await handler(post({ item: "tote" }, "key-1"));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: "validation_failed" });
    const valid = await handler(post(body, "key-1"));
    expect(valid.status).toBe(201);
    expect(ctx.calls).toBe(1);
  });

  it("replays declared response headers but never set-cookie", async () => {
    const ctx = makeCtx(),
      endpoint = defineEndpoint(
        {
          auth: "public",
          idempotency: {
            maxStoredResponseBytes: 65_536,
            principal: () => "user-1",
            retainCompletedMs: 86_400_000,
            retainPendingMs: 60_000,
            store: (c: OrderCtx) => c.store,
          },
          input: { body: v.object({ item: v.string(), qty: v.number() }) },
          invalidates: [],
          method: "POST",
          output: v.object({ id: v.string() }),
          path: "/orders",
          responseHeaders: { location: { required: true } },
          status: 201,
        } as never,
        (async () =>
          Response.json(
            { id: "order-1" },
            {
              headers: { location: "/orders/order-1", "set-cookie": "session=abc; Path=/" },
              status: 201,
            },
          )) as never,
      ),
      handler = createDispatcher([entryOf(endpoint)], ctx);
    const first = await handler(post(body, "key-1"));
    expect(first.headers.get("location")).toBe("/orders/order-1");
    const replay = await handler(post(body, "key-1"));
    expect(replay.headers.get("location")).toBe("/orders/order-1");
    expect(replay.headers.get("set-cookie")).toBeNull();
    expect(await replay.json()).toEqual({ id: "order-1" });
  });

  it("replays a 204 response without a body", async () => {
    const ctx = makeCtx(),
      endpoint = defineEndpoint(
        {
          auth: "public",
          idempotency: {
            maxStoredResponseBytes: 65_536,
            principal: () => "user-1",
            retainCompletedMs: 86_400_000,
            retainPendingMs: 60_000,
            store: (c: OrderCtx) => c.store,
          },
          invalidates: [],
          method: "DELETE",
          output: noContent(),
          path: "/orders/order-1",
        },
        async () => {
          ctx.calls += 1;
          return undefined;
        },
      ),
      handler = createDispatcher([entryOf(endpoint)], ctx);
    expect((await handler(deleteOrder())).status).toBe(204);
    const replay = await handler(deleteOrder());
    expect(replay.status).toBe(204);
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(await replay.text()).toBe("");
    expect(ctx.calls).toBe(1);
  });
});

describe("endpoint idempotency key placement", () => {
  it("sends the key through the testing client option", async () => {
    const ctx = makeCtx(),
      client = createTestClient(
        [
          orderEndpoint((c) => {
            c.calls += 1;
            return { id: "order-1" };
          }),
        ],
        { ctx },
      );
    const first = await client.request("POST", "/orders", { body, idempotencyKey: "key-1" });
    expect(first.status).toBe(201);
    const replay = await client.request("POST", "/orders", { body, idempotencyKey: "key-1" });
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(ctx.calls).toBe(1);
  });
});
