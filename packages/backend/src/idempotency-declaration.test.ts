import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import {
  createDispatcher,
  createMemoryEndpointIdempotencyStore,
  csv,
  defineEndpoint,
  multipart,
  raw,
  socket,
  sse,
  type Endpoint,
} from "./index.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";

type ErrorBodyOf<X> = X extends { schema: infer S }
  ? ErrorBodyOf<S>
  : X extends { _output?: infer T }
    ? NonNullable<T>
    : never;

const declaration = {
  maxStoredResponseBytes: 65_536,
  principal: () => "user-1",
  retainCompletedMs: 86_400_000,
  retainPendingMs: 60_000,
  store: createMemoryEndpointIdempotencyStore(),
};

function declare(extra: Record<string, unknown>): Endpoint {
  return defineEndpoint(
    {
      auth: "public",
      input: { body: v.object({ item: v.string() }) },
      invalidates: [],
      method: "POST",
      output: v.object({ id: v.string() }),
      path: "/orders",
      ...extra,
    } as never,
    (async () => ({ id: "order-1" })) as never,
  );
}

describe("idempotency declaration", () => {
  it("carries the declared policy and the framework error responses", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        errors: {
          409: v.object({ error: v.literal("insufficient_stock"), slug: v.string() }),
        },
        idempotency: declaration,
        input: { body: v.object({ item: v.string() }) },
        invalidates: [],
        method: "POST",
        output: v.object({ id: v.string() }),
        path: "/orders",
        status: 201,
      },
      async () => ({ id: "order-1" }),
    );
    expect(endpoint.idempotency).toMatchObject({
      maxStoredResponseBytes: 65_536,
      retainCompletedMs: 86_400_000,
      retainPendingMs: 60_000,
    });
    expect(Object.keys(endpoint.errors)).toEqual(["400", "409", "422"]);
    expectTypeOf<NonNullable<typeof endpoint.__types>["idempotency"]>().toEqualTypeOf<true>();
    type Errors = NonNullable<typeof endpoint.__types>["errors"];
    expectTypeOf<ErrorBodyOf<Errors[409]>>().toExtend<{
      error: "idempotency_in_progress" | "insufficient_stock";
    }>();
    expectTypeOf<ErrorBodyOf<Errors[400]>>().toExtend<{
      error: "idempotency_key_invalid" | "idempotency_key_required";
    }>();
    expectTypeOf<{
      error: "idempotency_key_invalid" | "idempotency_key_required";
    }>().toExtend<ErrorBodyOf<Errors[400]>>();
    expectTypeOf<ErrorBodyOf<Errors[422]>>().toExtend<{ error: "idempotency_key_reused" }>();
    expectTypeOf<{ error: "idempotency_key_reused" }>().toExtend<ErrorBodyOf<Errors[422]>>();
  });

  it("leaves an endpoint without the declaration unflagged", () => {
    const endpoint = declare({});
    expect(endpoint.idempotency).toBeUndefined();
    expect(Object.keys(endpoint.errors)).toEqual([]);
    expectTypeOf<NonNullable<typeof endpoint.__types>["idempotency"]>().toEqualTypeOf<boolean>();
  });

  it("merges into a declared response with its headers and description", () => {
    const endpoint = declare({
      errors: {
        422: {
          description: "The coupon does not apply.",
          headers: { "x-coupon": { required: true } },
          schema: v.object({ error: v.literal("coupon_minimum") }),
        },
      },
      idempotency: declaration,
    });
    const { 422: entry } = endpoint.errors;
    expect(entry).toMatchObject({ headers: { "x-coupon": { required: true } } });
    if (entry !== undefined && "description" in entry) {
      expect(entry.description).toContain("The coupon does not apply.");
      expect(entry.description).toContain("already used with a different payload");
    }
  });

  it("rejects a raw error response at an idempotency status", () => {
    expect(() => declare({ errors: { 422: raw("text/plain") }, idempotency: declaration })).toThrow(
      "raw 422 error response",
    );
  });

  it("rejects a non-object declaration and unknown fields", () => {
    expect(() => declare({ idempotency: true })).toThrow("idempotency as a non-object");
    expect(() => declare({ idempotency: { ...declaration, scope: "principal" } })).toThrow(
      'unknown field "scope"',
    );
  });

  it("rejects retention outside the declared bounds", () => {
    expect(() => declare({ idempotency: { ...declaration, retainPendingMs: "60s" } })).toThrow(
      "idempotency.retainPendingMs 60s",
    );
    expect(() => declare({ idempotency: { ...declaration, retainPendingMs: 0 } })).toThrow(
      "from 1 to 2592000000",
    );
    expect(() =>
      declare({ idempotency: { ...declaration, retainCompletedMs: 2_592_000_001 } }),
    ).toThrow("idempotency.retainCompletedMs 2592000001");
    expect(() => declare({ idempotency: { ...declaration, retainCompletedMs: -1 } })).toThrow(
      "from 0 to 2592000000",
    );
    expect(() => declare({ idempotency: { ...declaration, retainCompletedMs: 1.5 } })).toThrow(
      "integer number of milliseconds",
    );
    expect(
      declare({ idempotency: { ...declaration, retainCompletedMs: 0 } }).idempotency,
    ).toBeDefined();
  });

  it("rejects a stored-response cap outside the declared bounds", () => {
    expect(() =>
      declare({ idempotency: { ...declaration, maxStoredResponseBytes: "64k" } }),
    ).toThrow("idempotency.maxStoredResponseBytes 64k");
    expect(() => declare({ idempotency: { ...declaration, maxStoredResponseBytes: 0 } })).toThrow(
      "from 1 to 1000000",
    );
    expect(() =>
      declare({ idempotency: { ...declaration, maxStoredResponseBytes: 1_000_001 } }),
    ).toThrow("integer number of bytes");
    expect(() => declare({ idempotency: { ...declaration, maxStoredResponseBytes: 1.5 } })).toThrow(
      "integer number of bytes",
    );
  });

  it("rejects a principal that is not a function", () => {
    expect(() => declare({ idempotency: { ...declaration, principal: "session" } })).toThrow(
      "idempotency.principal outside a function",
    );
  });

  it("rejects a store without the contract or a scope declaration", () => {
    expect(() => declare({ idempotency: { ...declaration, store: {} } })).toThrow(
      "idempotency.store outside an endpoint idempotency store",
    );
    const { scope, ...withoutScope } = createMemoryEndpointIdempotencyStore();
    expect(scope).toBe("process");
    expect(() => declare({ idempotency: { ...declaration, store: withoutScope } })).toThrow(
      'declaring scope "process", "host", or "shared"',
    );
    const viaCtx = declare({
      idempotency: { ...declaration, store: () => declaration.store },
    });
    expect(viaCtx.idempotency).toBeDefined();
  });
});

describe("idempotency placement", () => {
  it("rejects safe methods", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      expect(() => declare({ idempotency: declaration, method })).toThrow(
        "declares idempotency on a safe method",
      );
    }
  });

  it("rejects streamed and raw outputs", () => {
    expect(() =>
      declare({
        idempotency: declaration,
        output: csv<{ id: string }>([{ name: "id", value: (row) => row.id }]),
      }),
    ).toThrow("beside a csv output");
    expect(() => declare({ idempotency: declaration, output: raw("text/plain") })).toThrow(
      "beside a raw output",
    );
    expect(() =>
      declare({ idempotency: declaration, method: "GET", output: sse({ tick: v.string() }) }),
    ).toThrow("beside a sse output");
    expect(() =>
      declare({
        idempotency: declaration,
        input: undefined,
        method: "GET",
        output: socket({ receive: v.string(), send: v.string() }),
      }),
    ).toThrow("beside a socket output");
  });

  it("rejects a multipart body", () => {
    const upload = multipart(v.object({ file: v.file({ maxSize: 100, types: ["text/plain"] }) }));
    expect(() => declare({ idempotency: declaration, input: { body: upload } })).toThrow(
      "beside a multipart body",
    );
  });

  it("rejects declaring the header in input.headers beside the declaration", () => {
    expect(() =>
      declare({
        idempotency: declaration,
        input: {
          body: v.object({ item: v.string() }),
          headers: v.object({ "Idempotency-Key": v.string() }),
        },
      }),
    ).toThrow("also declares the idempotency-key header in input.headers");
  });
});

function postOrder(path: string, key?: string): Request {
  return new Request(`http://localhost${path}`, {
    body: JSON.stringify({ item: "tote", qty: 1 }),
    headers: {
      "content-type": "application/json",
      ...(key === undefined ? {} : { "idempotency-key": key }),
    },
    method: "POST",
  });
}

describe("endpoint idempotency key placement", () => {
  it("rejects a key sent to an endpoint that does not declare idempotency", async () => {
    const ctx = { calls: 0 },
      plain = defineEndpoint(
        {
          auth: "public",
          input: { body: v.object({ item: v.string(), qty: v.number() }) },
          invalidates: [],
          method: "POST",
          output: v.object({ id: v.string() }),
          path: "/plain",
        },
        async () => {
          ctx.calls += 1;
          return { id: "order-1" };
        },
      ),
      handler = createDispatcher([entryOf(plain)], ctx);
    const rejected = await handler(postOrder("/plain", "key-1"));
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({ error: "idempotency_key_not_declared" });
    expect(ctx.calls).toBe(0);
    expect((await handler(postOrder("/plain"))).status).toBe(200);
  });

  it("allows the header when the endpoint declares it as input itself", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: {
          body: v.object({ item: v.string(), qty: v.number() }),
          headers: v.object({ "idempotency-key": v.string() }),
        },
        invalidates: [],
        method: "POST",
        output: v.object({ key: v.string() }),
        path: "/manual",
      },
      async (input) => ({ key: input.headers["idempotency-key"] }),
    );
    const handler = createDispatcher([entryOf(endpoint)], {});
    const response = await handler(postOrder("/manual", "manual-key"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ key: "manual-key" });
  });
});
