import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { defineEndpoint, socket, sse, withResponse } from "./index.ts";

import { assertDeclaration, assertOutputAndResponses } from "./endpoints/endpoint-declaration.ts";
import { assertOutputSchema, assertStatus } from "./endpoints/endpoint-declaration-output.ts";
import { assertWebhookPlacement, declaredCorsOf } from "./endpoints/endpoint-placement.ts";
import { brandEndpoint, isEndpoint, isSchema } from "./endpoints/endpoint.ts";
import { declaredFileBytes } from "./endpoints/file-bytes.ts";
import { handlerResultResponse } from "./endpoints/handler-result.ts";

import { okHandler } from "./dispatch.test-helpers.ts";

const schema = v.object({ ok: v.boolean() });

const tickSchema = v.object({ n: v.number() });
const fileObjectSchema = v.object({ file: v.file() });
const corsOf = (extra: Record<string, unknown>): unknown =>
  declaredCorsOf({
    context: "endpoint GET /x",
    declaredIdempotency: undefined,
    declaredRateLimits: undefined,
    declaredWebhook: undefined,
    options: {
      auth: "public",
      cors: { origins: ["https://partner.example"] },
      method: "GET",
      output: schema,
      path: "/x",
      ...extra,
    } as never,
  });

describe("endpoint declaration", () => {
  it("names declaration failures in full", () => {
    expect(() => assertDeclaration({ auth: "public", method: "GET", path: 123 })).toThrow(
      'endpoint path must be a string starting with "/"',
    );
    expect(() =>
      assertDeclaration({ auth: "public", extra: 1, method: "GET", path: "/x" }),
    ).toThrow(
      'endpoint GET /x declares an unknown field "extra": known fields are auth, cors, errors, formResponse, idempotency, input, invalidates, method, output, path, rateLimits, responseHeaders, status, transport, webhook',
    );
    expect(() =>
      assertDeclaration({ auth: "public", input: "no", method: "GET", path: "/x" }),
    ).toThrow("endpoint GET /x declares input outside an object");
    expect(() => assertDeclaration({ auth: "public", method: "GET", path: "/things/" })).toThrow(
      "must not be empty",
    );
    expect(() => assertDeclaration({ auth: "public", method: "GET", path: "//things" })).toThrow(
      "must not be empty",
    );
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: schema,
          path: "/x",
          responseHeaders: { connection: { required: true } },
        },
        okHandler,
      ),
    ).toThrow(
      'declares responseHeaders with the header "connection": the framework owns that header and the declaration covers the remaining response headers',
    );
  });

  it("allows coerce in a form webhook body under any casing", () => {
    expect(() =>
      assertDeclaration({
        auth: "public",
        input: { body: v.object({ n: v.coerce.number() }) },
        method: "POST",
        path: "/hook",
        webhook: { contentType: " Application/X-Www-Form-Urlencoded " },
      }),
    ).not.toThrow();
  });

  it("places rate limits beside the session requirement", () => {
    const store = {
      consume: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
      peek: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
      record: async () => undefined,
      reset: async () => undefined,
      scope: "process",
    };
    const session = {
      kamskiKind: "session",
      name: "session",
      resolve: () => ({ ok: true, value: { id: "s" } }),
    };
    const csrf = {
      dependsOn: [session],
      kamskiKind: "csrf",
      name: "csrf",
      resolve: () => ({ ok: true, value: true }),
    };
    const result = assertOutputAndResponses(
      {
        auth: { requires: [session, csrf] },
        invalidates: [],
        method: "POST",
        output: schema,
        path: "/x",
        rateLimits: [{ key: "ip", limit: 5, onMissingIp: "reject", store, windowSeconds: 60 }],
      } as never,
      "endpoint POST /x",
      [],
    );
    expect(result.rateLimits?.[0]?.sessionIndex).toBe(0);
    const other = {
      name: "other",
      resolve: () => ({ ok: true, value: true }),
    };
    const second = assertOutputAndResponses(
      {
        auth: { requires: [other, session] },
        invalidates: [],
        method: "POST",
        output: schema,
        path: "/second",
        rateLimits: [{ key: "ip", limit: 5, onMissingIp: "reject", store, windowSeconds: 60 }],
      } as never,
      "endpoint POST /second",
      [],
    );
    expect(second.rateLimits?.[0]?.sessionIndex).toBe(1);
    expect(() =>
      assertOutputAndResponses(
        {
          auth: "public",
          method: "GET",
          output: sse({ tick: tickSchema }),
          path: "/events",
          rateLimits: [{ key: "ip", limit: 5, onMissingIp: "reject", store, windowSeconds: 60 }],
        } as never,
        "endpoint GET /events",
        [],
      ),
    ).toThrow(
      "endpoint GET /events declares rateLimits beside sse events: a stream cannot answer a rate limit denial after it opens",
    );
  });
});

describe("endpoint statuses", () => {
  it("answers the sse and socket statuses", () => {
    expect(
      assertStatus(
        { method: "GET", output: socket({ receive: schema, send: schema }) } as never,
        "endpoint GET /sock",
      ),
    ).toBe(101);
    expect(
      assertStatus(
        { method: "GET", output: socket({ receive: schema, send: schema }), status: 101 } as never,
        "endpoint GET /sock",
      ),
    ).toBe(101);
    expect(() =>
      assertStatus(
        { method: "GET", output: sse({ tick: schema }), status: 201 } as never,
        "endpoint GET /events",
      ),
    ).toThrow(
      "endpoint GET /events declares status, errors, or rateLimits beside sse events: an sse endpoint answers 200 and reports failures as events",
    );
    expect(() =>
      assertStatus(
        { method: "GET", output: sse({ tick: schema }), rateLimits: [] } as never,
        "endpoint GET /events",
      ),
    ).toThrow(
      "endpoint GET /events declares status, errors, or rateLimits beside sse events: an sse endpoint answers 200 and reports failures as events",
    );
    expect(() => {
      assertOutputSchema(
        { method: "GET", output: fileObjectSchema } as never,
        "endpoint GET /file",
      );
    }).toThrow(
      "endpoint GET /file declares v.file in output: files arrive only in a multipart body",
    );
    expect(() => {
      assertOutputSchema(
        {
          method: "GET",
          output: socket({
            receive: schema,
            send: fileObjectSchema,
          }),
        } as never,
        "endpoint GET /sock",
      );
    }).toThrow(
      "endpoint GET /sock declares v.file in output: files arrive only in a multipart body",
    );
  });
});

describe("endpoint placement", () => {
  it("places webhooks and cors declarations", () => {
    const webhook = {
      contentType: "application/json",
      signatureHeader: "x-sig",
      verify: async () => true,
    };
    for (const method of ["HEAD", "OPTIONS"]) {
      expect(() => {
        assertWebhookPlacement({
          context: `endpoint ${method} /hook`,
          declaredIdempotency: undefined,
          options: {
            auth: "public",
            input: { body: schema },
            method,
            output: schema,
            path: "/hook",
          } as never,
          webhook,
        });
      }).toThrow(`declares webhook on ${method}`);
    }
    expect(corsOf({ responseHeaders: { "x-a": { required: false } } })).toMatchObject({
      origins: ["https://partner.example"],
    });
    expect(
      corsOf({ errors: { 409: { headers: { "x-a": { required: false } }, schema } } }),
    ).toMatchObject({ origins: ["https://partner.example"] });
    expect(() => corsOf({ errors: { 409: { extra: 1, schema } } })).toThrow(
      'declares error responses for status 409 with the unknown field "extra"',
    );
    let reads = 0;
    const shifting: Record<string, unknown> = {};
    Object.defineProperty(shifting, "errors", {
      get(): unknown {
        reads += 1;
        return reads === 1 ? {} : { 409: { extra: 1, schema } };
      },
    });
    expect(() =>
      declaredCorsOf({
        context: "endpoint GET /x",
        declaredIdempotency: undefined,
        declaredRateLimits: undefined,
        declaredWebhook: undefined,
        options: Object.assign(shifting, {
          auth: "public",
          cors: { origins: ["https://partner.example"] },
          method: "GET",
          output: schema,
          path: "/x",
        }) as never,
      }),
    ).toThrow('declares error responses for status 409 with the unknown field "extra"');
  });

  it("brands endpoints and reads invalid socket declarations", () => {
    const value = brandEndpoint({});
    expect(isEndpoint(value)).toBe(true);
    expect(Reflect.get(value, Symbol.for("kamski.endpoint"))).toBe(true);
    const broken = socket({ receive: schema, send: 123 } as never) as unknown as Record<
      string,
      unknown
    >;
    expect(broken.receive).toBe(schema);
    expect(broken.send).toBe(123);
    const empty = socket(null as never) as unknown as Record<string, unknown>;
    expect(empty.receive).toBeUndefined();
    expect(empty.send).toBeUndefined();
    const callable = Object.assign(() => undefined, { receive: schema, send: schema });
    const fromCallable = socket(callable as never) as unknown as Record<string, unknown>;
    expect(fromCallable.receive).toBeUndefined();
    expect(fromCallable.send).toBeUndefined();
    expect(declaredFileBytes(null)).toBeNull();
    expect(declaredFileBytes(undefined)).toBe(0);
    expect(declaredFileBytes("not a schema")).toBeNull();
    const described = Object.assign(() => undefined, {
      description: { kind: "file", maxSize: 5 },
    });
    expect(declaredFileBytes(described)).toBeNull();
    expect(isSchema({ run: () => undefined, runAt: 123 })).toBe(false);
    expect(isSchema({ run: 123, runAt: () => undefined })).toBe(false);
    const plain = defineEndpoint(
      { auth: "public", method: "GET", output: schema, path: "/plain" },
      okHandler,
    );
    expect(plain).not.toHaveProperty("cors");
    expect(plain).not.toHaveProperty("formResponse");
    expect(plain).not.toHaveProperty("idempotency");
    expect(plain).not.toHaveProperty("webhook");
  });
});

describe("handler results", () => {
  it("requires supplied headers and attaches them to a json failure", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: schema,
        path: "/x",
        responseHeaders: { "x-a": { required: true } },
      },
      okHandler,
    );
    const missing = await handlerResultResponse(
      endpoint,
      withResponse({ ok: true }, { headers: {} }),
      { notifyInvalidEvent: () => undefined },
    );
    expect(missing.status).toBe(500);
    const failed = await handlerResultResponse(
      endpoint,
      withResponse({ ok: "no" } as never, { headers: { "x-a": "1" } }),
      { notifyInvalidEvent: () => undefined },
    );
    expect(failed.status).toBe(500);
    expect(failed.headers.get("x-a")).toBe("1");
    const optional = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: schema,
        path: "/optional",
        responseHeaders: { "x-a": { required: false }, "x-b": { required: true } },
      },
      okHandler,
    );
    const missingRequired = await handlerResultResponse(
      optional,
      withResponse({ ok: true }, { headers: { "x-a": "1" } }),
      { notifyInvalidEvent: () => undefined },
    );
    expect(missingRequired.status).toBe(500);
    const supplied = await handlerResultResponse(
      optional,
      withResponse({ ok: true }, { headers: { "x-b": "1" } }),
      { notifyInvalidEvent: () => undefined },
    );
    expect(supplied.status).toBe(200);
  });

  it("refuses a direct response for a socket output", async () => {
    const endpoint = {
      access: { kind: "public" },
      input: {},
      method: "GET",
      output: socket({ receive: schema, send: schema }),
      path: "/sock",
      responseHeaders: {},
      status: 200,
    };
    const response = await handlerResultResponse(endpoint as never, Response.json({ ok: true }), {
      notifyInvalidEvent: () => undefined,
    });
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "response_validation_failed" });
  });
});
