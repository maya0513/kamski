import { describe, expect, it } from "vite-plus/test";
import {
  defineEndpoint,
  defineRequirement,
  json,
  raw,
  sse,
  withResponse,
  type Endpoint,
} from "./index.ts";
import { v } from "@kamski-js/validation";
import { declaredErrorInfo } from "./endpoints/declared-response.ts";
import { caller, entryOf, epWith, okOutput } from "./dispatch.test-helpers.ts";
import { documentOf, operationOf } from "./openapi.test-helpers.ts";
import {
  expectPlainError,
  expectTypeError,
} from "../../../scripts/test-helpers/declaration-errors.ts";

async function* tickEvents(): AsyncGenerator<never> {}

async function statusOf(ep: Endpoint): Promise<Response> {
  return caller([entryOf(ep)], null)("/x");
}

describe("declared response headers", () => {
  it("accepts declared headers from withResponse and direct Responses", async () => {
    const wrapped = epWith(
      async () => withResponse({ ok: true }, { headers: { "X-Trace": "t1" }, setCookie: "a=b" }),
      { responseHeaders: { "x-trace": { description: "Trace id.", required: true } } },
    );
    const wrappedRes = await statusOf(wrapped);
    expect(wrappedRes.status).toBe(200);
    expect(wrappedRes.headers.get("x-trace")).toBe("t1");
    expect(wrappedRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(wrappedRes.headers.getSetCookie()).toEqual(["a=b"]);
    const direct = epWith(
      async () => Response.json({ ok: true }, { headers: { "x-trace": "t2" } }),
      { responseHeaders: { "x-trace": "Trace id." } },
    );
    const directRes = await statusOf(direct);
    expect(directRes.headers.get("x-trace")).toBe("t2");
    const rawEp = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: raw("text/plain"),
        path: "/x",
        responseHeaders: { "content-disposition": { description: "File name.", required: true } },
      },
      async () =>
        new Response("hi", {
          headers: { "content-disposition": "attachment", "content-type": "text/plain" },
        }),
    );
    const rawRes = await statusOf(rawEp);
    expect(rawRes.status).toBe(200);
  });

  it("rejects undeclared headers and missing required headers with 500", async () => {
    const cases: Endpoint[] = [
      epWith(async () => withResponse({ ok: true }, { headers: { "x-other": "1" } }), {
        responseHeaders: { "x-trace": "Trace id." },
      }),
      epWith(async () => withResponse({ ok: true }, { headers: { "content-type": "text/html" } })),
      epWith(async () => withResponse({ ok: true }, { headers: { "set-cookie": "a=b" } })),
      epWith(async () => ({ ok: true }), {
        responseHeaders: { "x-trace": { required: true } },
      }),
      epWith(async () => withResponse({ ok: true }, { headers: {} }), {
        responseHeaders: { "x-trace": { required: true } },
      }),
      epWith(async () => Response.json({ ok: true }, { headers: { "cache-control": "public" } })),
      epWith(async () =>
        Response.json({ ok: true }, { headers: { "x-content-type-options": "sniff" } }),
      ),
    ];
    const errorCase = epWith(async () => json(404, { error: "gone" }), {
      errors: { 404: v.object({ error: v.literal("gone") }) },
      responseHeaders: { "x-trace": "Trace id." },
    });
    await Promise.all(
      cases.map(async (ep) => {
        const res = await statusOf(ep);
        expect(res.status).toBe(500);
        await expect(res.json()).resolves.toEqual({ error: "response_validation_failed" });
      }),
    );
    const errorRes = await statusOf(errorCase);
    expect(errorRes.status).toBe(404);
  });

  it("validates error response headers against the error declaration and marks the response", async () => {
    const limited = epWith(
      async () =>
        Response.json(
          { error: "rate_limited" },
          { headers: { "retry-after": "30", "set-cookie": "seen=1" }, status: 429 },
        ),
      {
        errors: {
          429: {
            description: "Rate limited.",
            headers: { "retry-after": { description: "Seconds to wait.", required: true } },
            schema: v.object({ error: v.literal("rate_limited") }),
          },
        },
      },
    );
    const res = await statusOf(limited);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(res.headers.get("x-kamski-declared-error")).toBe("1");
    expect(res.headers.getSetCookie()).toEqual(["seen=1"]);
    const missing = epWith(async () => json(429, { error: "rate_limited" }), {
      errors: {
        429: {
          description: "Rate limited.",
          headers: { "retry-after": { required: true } },
          schema: v.object({ error: v.literal("rate_limited") }),
        },
      },
    });
    const missingRes = await statusOf(missing);
    expect(missingRes.status).toBe(500);
    const forged = epWith(
      async () =>
        Response.json(
          { error: "gone" },
          { headers: { "x-kamski-declared-error": "1" }, status: 404 },
        ),
      { errors: { 404: v.object({ error: v.literal("gone") }) } },
    );
    const forgedRes = await statusOf(forged);
    expect(forgedRes.status).toBe(500);
    const rawError = epWith(
      async () =>
        new Response("<svg/>", {
          headers: { "content-type": "image/svg+xml", "x-trace": "t" },
          status: 404,
        }),
      {
        errors: {
          404: {
            description: "Missing.",
            headers: { "x-trace": "Trace id." },
            schema: raw("image/svg+xml"),
          },
        },
      },
    );
    const rawRes = await statusOf(rawError);
    expect(rawRes.status).toBe(404);
    expect(rawRes.headers.get("x-kamski-declared-error")).toBe("1");
  });
});

describe("framework response headers", () => {
  it("keeps framework and requirement headers beside the declaration", async () => {
    const gate = defineRequirement<boolean, unknown>("gate", async () => ({
      ok: false as const,
      response: Response.json(
        { error: "unauthorized" },
        {
          headers: { "cache-control": "private", "x-content-type-options": "custom" },
          status: 401,
        },
      ),
    }));
    const ep = defineEndpoint(
      {
        auth: { requires: [gate] },
        method: "GET",
        output: okOutput,
        path: "/x",
      },
      async () => ({ ok: true }),
    );
    const res = await statusOf(ep);
    expect(res.status).toBe(401);
    expect(res.headers.get("x-content-type-options")).toBe("custom");
    expect(res.headers.get("cache-control")).toBe("private");
  });
});

describe("response header declaration validation", () => {
  it("validates response header declarations", () => {
    const badType: Record<string, unknown>[] = [
      { responseHeaders: "x-trace" },
      { responseHeaders: ["x-trace"] },
      { responseHeaders: { "x-trace": 1 } },
      { responseHeaders: { "x-trace": null } },
      { responseHeaders: { "x-trace": ["Trace."] } },
      { responseHeaders: { "x-trace": { description: 1 } } },
      { responseHeaders: { "x-trace": { required: "yes" } } },
    ];
    for (const extra of badType) {
      expectTypeError(() => epWith(async () => ({ ok: true }), extra));
    }
    const badValue: Record<string, unknown>[] = [
      { responseHeaders: { "bad name": "Trace." } },
      { responseHeaders: { "X-Trace": "Trace.", "x-trace": "Trace." } },
      { responseHeaders: { "content-type": "Type." } },
      { responseHeaders: { "set-cookie": "Cookie." } },
      { responseHeaders: { "x-content-type-options": "Nosniff." } },
      { responseHeaders: { "content-length": "Length." } },
      { responseHeaders: { "x-kamski-declared-error": "Marker." } },
      { responseHeaders: { "x-trace": "" } },
      { responseHeaders: { "x-trace": { description: "" } } },
      { responseHeaders: { "x-trace": { schema: "string" } } },
      {
        errors: {
          404: {
            description: "Missing.",
            headers: { "content-type": "Type." },
            schema: v.object({ error: v.string() }),
          },
        },
      },
    ];
    for (const extra of badValue) {
      expectPlainError(() => epWith(async () => ({ ok: true }), extra));
    }
    const tickSchema = v.object({ n: v.number() });
    const sseDeclared = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: sse({ tick: tickSchema }),
        path: "/events",
        responseHeaders: { "x-trace": "Trace." },
      },
      tickEvents,
    );
    expect(sseDeclared.responseHeaders).toEqual({
      "x-trace": { description: "Trace.", required: false },
    });
    const bare = epWith(async () => ({ ok: true }), { responseHeaders: { "x-trace": {} } });
    expect(bare.responseHeaders).toEqual({ "x-trace": { required: false } });
  });

  it("carries declared header names in the handler return type", () => {
    const declared = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: okOutput,
        path: "/declared",
        responseHeaders: { "x-trace": "Trace id." },
      },
      async () => withResponse({ ok: true }, { headers: { "x-trace": "t" } }),
    );
    expect(declared.responseHeaders).toEqual({
      "x-trace": { description: "Trace id.", required: false },
    });
    const undeclared = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: okOutput,
        path: "/undeclared",
        responseHeaders: { "x-trace": "Trace id." },
      },
      async () =>
        // @ts-expect-error the header name is outside the declaration
        withResponse({ ok: true }, { headers: { "x-other": "t" } }),
    );
    expect(undeclared.path).toBe("/undeclared");
    const none = defineEndpoint(
      { auth: "public", method: "GET", output: okOutput, path: "/none" },
      async () =>
        // @ts-expect-error the endpoint declares no response headers
        withResponse({ ok: true }, { headers: { "x-other": "t" } }),
    );
    expect(none.path).toBe("/none");
  });

  it("lists declared error statuses with the raw ones marked", () => {
    const ep = epWith(async () => ({ ok: true }), {
      errors: {
        429: v.object({ error: v.string() }),
        404: { description: "Missing.", schema: raw("image/svg+xml") },
        410: raw("text/plain"),
        400: v.object({ error: v.string() }),
      },
    });
    expect(declaredErrorInfo(ep)).toEqual({
      errorHeaders: {},
      errorStatuses: [400, 404, 410, 429],
      noContent: false,
      rawErrorStatuses: [404, 410],
      responseHeaders: [],
    });
    expect(declaredErrorInfo(epWith(async () => ({ ok: true })))).toEqual({
      errorHeaders: {},
      errorStatuses: [],
      noContent: false,
      rawErrorStatuses: [],
      responseHeaders: [],
    });
  });
});

describe("generateOpenApi declared response headers", () => {
  it("describes success, declared error, and requirement response headers", () => {
    const requirement = defineRequirement<boolean, unknown>(
      "quota",
      async () => ({ ok: true as const, value: true }),
      {
        openapi: {
          responses: {
            429: {
              description: "Quota exhausted.",
              headers: { "retry-after": "Seconds to wait." },
              schema: v.object({ error: v.literal("quota") }),
            },
          },
        },
      },
    );
    const ep = defineEndpoint(
      {
        auth: { requires: [requirement] },
        errors: {
          404: {
            description: "Missing.",
            headers: { "x-trace": { description: "Trace id.", required: true } },
            schema: v.object({ error: v.literal("gone") }),
          },
        },
        method: "GET",
        output: okOutput,
        path: "/x",
        responseHeaders: {
          "x-bare": {},
          "x-trace": { description: "Trace id.", required: true },
        },
      },
      async () => withResponse({ ok: true }, { headers: { "x-trace": "t" } }),
    );
    const rawEp = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: raw("text/plain"),
        path: "/raw",
        responseHeaders: { "content-disposition": "Download file name." },
      },
      async () => new Response("hi", { headers: { "content-type": "text/plain" } }),
    );
    const rawBareEp = defineEndpoint(
      { auth: "public", method: "GET", output: raw("text/plain"), path: "/raw-bare" },
      async () => new Response("hi", { headers: { "content-type": "text/plain" } }),
    );
    const doc = documentOf([entryOf(ep), entryOf(rawEp), entryOf(rawBareEp)]),
      operation = operationOf(doc, "/x", "get"),
      responses = operation.responses as unknown as Record<
        string,
        { headers?: Record<string, unknown> }
      >;
    expect(responses["200"]?.headers).toEqual({
      "x-bare": { required: false, schema: { type: "string" } },
      "x-trace": { description: "Trace id.", required: true, schema: { type: "string" } },
    });
    expect(responses["404"]?.headers).toEqual({
      "x-kamski-declared-error": {
        description: "Marks a response produced from the declared error shape.",
        required: false,
        schema: { const: "1", type: "string" },
      },
      "x-trace": { description: "Trace id.", required: false, schema: { type: "string" } },
    });
    expect(responses["429"]?.headers).toEqual({
      "retry-after": {
        description: "Seconds to wait.",
        required: false,
        schema: { type: "string" },
      },
    });
    expect(responses["500"]?.headers).toBeUndefined();
    const rawOperation = operationOf(doc, "/raw", "get"),
      rawResponses = rawOperation.responses as unknown as Record<
        string,
        { headers?: Record<string, unknown> }
      >;
    expect(rawResponses["200"]?.headers).toEqual({
      "content-disposition": {
        description: "Download file name.",
        required: false,
        schema: { type: "string" },
      },
    });
    const rawBareOperation = operationOf(doc, "/raw-bare", "get"),
      rawBareResponses = rawBareOperation.responses as unknown as Record<
        string,
        { headers?: Record<string, unknown> }
      >;
    expect(rawBareResponses["200"]?.headers).toBeUndefined();
  });
});
