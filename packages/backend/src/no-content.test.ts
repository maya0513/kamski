import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { createMemoryRateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import {
  createDispatcher,
  createMemoryEndpointIdempotencyStore,
  csv,
  defineEndpoint,
  json,
  noContent,
  raw,
  sse,
  withResponse,
  type Endpoint,
  type EndpointOptions,
  type NoContentEndpointOptions,
  type NoContentOutput,
} from "./index.ts";
import { caller, entryOf } from "./dispatch.test-helpers.ts";

type Empty = Record<never, never>;

async function* emptyTick(): AsyncGenerator<never> {}

function declare(extra: Record<string, unknown>, handler: () => unknown = async () => undefined) {
  return defineEndpoint(
    {
      auth: "public",
      invalidates: [],
      method: "DELETE",
      output: noContent(),
      path: "/things/[id]",
      input: { params: v.object({ id: v.string() }) },
      ...extra,
    } as never,
    handler as never,
  );
}

describe("noContent declaration", () => {
  it("defaults to 204, and to 200 on HEAD, with the method captured in the type", () => {
    const deleted = defineEndpoint(
      { auth: "public", method: "DELETE", invalidates: [], output: noContent(), path: "/things" },
      async () => undefined,
    );
    expect(deleted.status).toBe(204);
    expectTypeOf<NonNullable<typeof deleted.__types>["method"]>().toEqualTypeOf<"DELETE">();
    expectTypeOf<NonNullable<typeof deleted.__types>["output"]>().toEqualTypeOf<NoContentOutput>();
    const head = defineEndpoint(
      {
        auth: "public",
        method: "HEAD",
        output: noContent(),
        path: "/things",
        responseHeaders: { etag: { required: true } },
        status: 200,
      },
      async () => withResponse(undefined, { headers: { etag: '"v1"' } }),
    );
    expect(head.status).toBe(200);
    expectTypeOf<NonNullable<typeof head.__types>["method"]>().toEqualTypeOf<"HEAD">();
    expect(declare({ status: 204 }).status).toBe(204);
  });

  it("rejects every other status beside a no-content output", () => {
    expect(() => declare({ status: 200 })).toThrow(
      "declares status 200 beside a no-content output: a DELETE no-content endpoint answers 204",
    );
    expect(() => declare({ method: "HEAD", status: 204 })).toThrow(
      "declares status 204 beside a no-content output: a HEAD no-content endpoint answers 200",
    );
    expect(() => declare({ status: 201 })).toThrow("answers 204");
  });

  it("forbids 205 for body, no-content, and sse outputs", () => {
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/x",
          status: 205 as never,
        },
        async () => ({ ok: true }),
      ),
    ).toThrow("declares status 205: 205 Reset Content is not a supported success status");
    expect(() => declare({ status: 205 })).toThrow("declares status 205");
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: sse({ tick: v.string() }),
          path: "/events",
          status: 205,
        } as never,
        emptyTick as never,
      ),
    ).toThrow("declares status 205");
  });

  it("directs a body output with status 204 to noContent()", () => {
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          invalidates: [],
          method: "DELETE",
          output: v.object({ ok: v.boolean() }),
          path: "/x",
          status: 204 as never,
        },
        async () => ({ ok: true }),
      ),
    ).toThrow(
      "declares status 204 beside a body output: 204 carries no body, so declare output: noContent()",
    );
  });

  it("rejects body outputs on HEAD", () => {
    const outputs = [
      v.object({ ok: v.boolean() }),
      raw("text/plain"),
      csv([{ name: "ok", value: () => true }]),
    ];
    for (const output of outputs) {
      expect(() =>
        defineEndpoint(
          { auth: "public", method: "HEAD", output, path: "/x" } as never,
          (async () => ({ ok: true })) as never,
        ),
      ).toThrow(
        "declares a body output on HEAD: a HEAD response carries no body, so declare output: noContent()",
      );
    }
  });
});

describe("noContent declaration types and combinations", () => {
  it("narrows the status types at declaration", () => {
    const bodyOptions: EndpointOptions<
      Empty,
      { ok: boolean },
      readonly [],
      Empty,
      Empty,
      unknown,
      "GET"
    > = {
      auth: "public",
      method: "GET",
      output: v.object({ ok: v.boolean() }),
      path: "/x",
      // @ts-expect-error a body output cannot declare 204
      status: 204,
    };
    expect(bodyOptions.status).toBe(204);
    const wrongStatus: NoContentEndpointOptions<
      Empty,
      readonly [],
      Empty,
      Empty,
      unknown,
      "DELETE"
    > = {
      auth: "public",
      invalidates: [],
      method: "DELETE",
      output: noContent(),
      path: "/y",
      // @ts-expect-error a DELETE no-content endpoint answers 204, not 200
      status: 200,
    };
    expect(wrongStatus.status).toBe(200);
    const wrongHeadStatus: NoContentEndpointOptions<
      Empty,
      readonly [],
      Empty,
      Empty,
      unknown,
      "HEAD"
    > = {
      auth: "public",
      method: "HEAD",
      output: noContent(),
      path: "/z",
      // @ts-expect-error a HEAD no-content endpoint answers 200, not 204
      status: 204,
    };
    expect(wrongHeadStatus.status).toBe(204);
  });

  it("allows idempotency, rateLimits, cors, and webhook beside noContent()", async () => {
    const combined = defineEndpoint(
      {
        auth: "public",
        cors: { exposeHeaders: ["retry-after"], origins: ["https://partner.example"] },
        idempotency: {
          maxStoredResponseBytes: 1024,
          principal: () => "user-1",
          retainCompletedMs: 60_000,
          retainPendingMs: 60_000,
          store: createMemoryEndpointIdempotencyStore(),
        },
        invalidates: [],
        method: "DELETE",
        output: noContent(),
        path: "/things",
        rateLimits: [
          { key: () => "all", limit: 5, store: createMemoryRateLimitStore(), windowSeconds: 60 },
        ],
      },
      async () => undefined,
    );
    expect(combined.status).toBe(204);
    expect(Object.keys(combined.errors).toSorted()).toEqual(["400", "409", "422", "429"]);
    expectTypeOf<NonNullable<typeof combined.__types>["errors"]>().toExtend<{
      409: unknown;
      429: unknown;
    }>();
    expect(combined.cors?.origins).toEqual(["https://partner.example"]);

    const webhook = defineEndpoint(
      {
        auth: "public",
        input: { body: v.object({ event: v.string() }) },
        invalidates: [],
        method: "POST",
        output: noContent(),
        path: "/webhooks/things",
        webhook: {
          contentType: "application/json",
          signatureHeader: "x-signature",
          verify: () => true,
        },
      },
      async () => undefined,
    );
    const handler = createDispatcher([entryOf(webhook)], null);
    const response = await handler(
      new Request("http://localhost/webhooks/things", {
        body: JSON.stringify({ event: "thing.deleted" }),
        headers: { "content-type": "application/json", "x-signature": "sig" },
        method: "POST",
      }),
    );
    expect(response.status).toBe(204);
    await expect(response.text()).resolves.toBe("");
  });
});

describe("noContent dispatch", () => {
  it("answers void and withResponse(undefined) with declared headers and no body", async () => {
    const plain = declare({});
    const plainRes = await caller([entryOf(plain)], null)("/things/1", { method: "DELETE" });
    expect(plainRes.status).toBe(204);
    expect(plainRes.headers.get("content-type")).toBeNull();
    await expect(plainRes.text()).resolves.toBe("");

    const headed = declare({ responseHeaders: { etag: { required: true } } }, async () =>
      withResponse(undefined, {
        headers: { etag: '"v2"' },
        setCookie: "seen=1; Path=/",
      }),
    );
    const headedRes = await caller([entryOf(headed)], null)("/things/1", { method: "DELETE" });
    expect(headedRes.status).toBe(204);
    expect(headedRes.headers.get("etag")).toBe('"v2"');
    expect(headedRes.headers.get("set-cookie")).toContain("seen=1");
    await expect(headedRes.text()).resolves.toBe("");
  });

  it("answers HEAD with 200, declared headers, and no body", async () => {
    const head = declare(
      { method: "HEAD", responseHeaders: { etag: { required: true } } },
      async () => withResponse(undefined, { headers: { etag: '"v1"' } }),
    );
    const res = await caller([entryOf(head)], null)("/things/1", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBe('"v1"');
    await expect(res.text()).resolves.toBe("");
  });

  it("rejects a non-undefined handler value with 500", async () => {
    const cases: Endpoint[] = [
      declare({}, async () => ({ ok: true })),
      declare({}, async () => null),
      declare({}, async () => withResponse({ ok: true })),
      declare({ responseHeaders: { etag: { required: true } } }, async () => undefined),
      declare({}, async () => withResponse(undefined, { headers: { "x-other": "1" } })),
    ];
    await Promise.all(
      cases.map(async (endpoint) => {
        const res = await caller([entryOf(endpoint)], null)("/things/1", { method: "DELETE" });
        expect(res.status).toBe(500);
        await expect(res.json()).resolves.toEqual({ error: "response_validation_failed" });
      }),
    );
  });

  it("validates a handler Response as an empty body without a content type", async () => {
    const accepted = declare(
      { responseHeaders: { etag: { required: true } } },
      async () => new Response(null, { headers: { etag: '"v3"' }, status: 204 }),
    );
    const acceptedRes = await caller([entryOf(accepted)], null)("/things/1", {
      method: "DELETE",
    });
    expect(acceptedRes.status).toBe(204);
    expect(acceptedRes.headers.get("etag")).toBe('"v3"');

    const cases: Endpoint[] = [
      declare({}, async () => new Response("body", { status: 200 })),
      declare(
        {},
        async () =>
          new Response(null, { headers: { "content-type": "application/json" }, status: 204 }),
      ),
      declare(
        { responseHeaders: { etag: { required: true } } },
        async () => new Response(null, { status: 204 }),
      ),
      declare({}, async () => new Response(null, { headers: { "x-other": "1" }, status: 204 })),
      declare({}, async () => new Response(null, { status: 200 })),
    ];
    await Promise.all(
      cases.map(async (endpoint) => {
        const res = await caller([entryOf(endpoint)], null)("/things/1", { method: "DELETE" });
        expect(res.status).toBe(500);
        await expect(res.json()).resolves.toEqual({ error: "response_validation_failed" });
      }),
    );
    const headWithBody = declare(
      { method: "HEAD" },
      async () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new TextEncoder().encode("body"));
              controller.close();
            },
          }),
        ),
    );
    const headRes = await caller([entryOf(headWithBody)], null)("/things/1", { method: "HEAD" });
    expect(headRes.status).toBe(500);
    await expect(headRes.json()).resolves.toEqual({ error: "response_validation_failed" });
    const erroring = declare(
      { method: "HEAD" },
      async () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(new Error("stream failed"));
            },
          }),
        ),
    );
    const erroringRes = await caller([entryOf(erroring)], null)("/things/1", { method: "HEAD" });
    expect(erroringRes.status).toBe(500);
    await expect(erroringRes.json()).resolves.toEqual({ error: "response_validation_failed" });
  });

  it("still answers declared error Responses with a body", async () => {
    const endpoint = declare(
      { errors: { 404: v.object({ error: v.literal("gone") }) } },
      async () => json(404, { error: "gone" }),
    );
    const res = await caller([entryOf(endpoint)], null)("/things/1", { method: "DELETE" });
    expect(res.status).toBe(404);
    expect(res.headers.get("x-kamski-declared-error")).toBe("1");
    await expect(res.json()).resolves.toEqual({ error: "gone" });
  });
});
