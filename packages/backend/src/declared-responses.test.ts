import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, json, noContent, raw, sse, withResponse, type Endpoint } from "./index.ts";
import { makeSchema, v } from "@kamski-js/validation";
import { caller, entryOf, epWith } from "./dispatch.test-helpers.ts";
import { declaredErrorInfo } from "./endpoints/declared-response.ts";

async function* emptyTick(): AsyncGenerator<never> {}

describe("declared status and error responses", () => {
  it("answers plain values and withResponse with the declared status", async () => {
    const created = epWith(async () => ({ ok: true }), { status: 201 });
    expect(created.status).toBe(201);
    const res = await caller([entryOf(created)], null)("/x");
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toEqual({ ok: true });
    const wrapped = epWith(async () => withResponse({ ok: true }, { headers: { "x-a": "1" } }), {
      responseHeaders: { "x-a": "A marker." },
      status: 202,
    });
    const wrappedRes = await caller([entryOf(wrapped)], null)("/x");
    expect(wrappedRes.status).toBe(202);
    expect(wrappedRes.headers.get("x-a")).toBe("1");
  });

  it("answers a no-content endpoint with 204 and a null body", async () => {
    const ep = defineEndpoint(
      { auth: "public", method: "DELETE", invalidates: [], output: noContent(), path: "/x" },
      async () => undefined,
    );
    const res = await caller([entryOf(ep)], null)("/x", { method: "DELETE" });
    expect(res.status).toBe(204);
    expect(res.headers.get("content-type")).toBeNull();
    await expect(res.text()).resolves.toBe("");
  });

  it("passes declared error and success Responses through after validation", async () => {
    const missing = epWith(async () => json(404, { error: "gone" }), {
      errors: { 404: v.object({ error: v.literal("gone") }) },
    });
    const res = await caller([entryOf(missing)], null)("/x");
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: "gone" });
    const wrapped = epWith(async () => json(409, { error: "busy" }), {
      errors: {
        409: { description: "Busy", schema: v.object({ error: v.literal("busy") }) },
      },
    });
    expect((await caller([entryOf(wrapped)], null)("/x")).status).toBe(409);
    const rawError = epWith(
      async () =>
        new Response("<svg/>", {
          headers: { "content-type": "image/svg+xml; charset=utf-8" },
          status: 404,
        }),
      { errors: { 404: raw("image/svg+xml; charset=utf-8") } },
    );
    const rawRes = await caller([entryOf(rawError)], null)("/x");
    expect(rawRes.status).toBe(404);
    await expect(rawRes.text()).resolves.toBe("<svg/>");
    const rawOk = defineEndpoint(
      { auth: "public", method: "GET", output: raw("text/plain"), path: "/raw" },
      async () => new Response("hi", { headers: { "content-type": "text/plain" } }),
    );
    const rawOkRes = await caller([entryOf(rawOk)], null)("/raw");
    expect(rawOkRes.status).toBe(200);
    await expect(rawOkRes.text()).resolves.toBe("hi");
  });

  it("rejects undeclared or mismatched handler Responses with 500", async () => {
    const cases: Endpoint[] = [
      epWith(async () => json(404, { error: "gone" })),
      epWith(async () => json(201, { ok: true })),
      epWith(async () => json(404, { error: "other" }), {
        errors: { 404: v.object({ error: v.literal("gone") }) },
      }),
      epWith(
        async () =>
          new Response('{"error":"gone"}', {
            headers: { "content-type": "text/plain" },
            status: 404,
          }),
        { errors: { 404: v.object({ error: v.literal("gone") }) } },
      ),
      epWith(
        async () =>
          new Response("not json", {
            headers: { "content-type": "application/json" },
            status: 404,
          }),
        { errors: { 404: v.object({ error: v.literal("gone") }) } },
      ),
      epWith(
        async () =>
          new Response("plain", { headers: { "content-type": "text/plain" }, status: 404 }),
        { errors: { 404: raw("image/svg+xml") } },
      ),
      epWith(async () => new Response(null, { status: 404 }), {
        errors: { 404: v.object({ error: v.literal("gone") }) },
      }),
    ];
    await Promise.all(
      cases.map(async (ep) => {
        const res = await caller([entryOf(ep)], null)("/x");
        expect(res.status).toBe(500);
        await expect(res.json()).resolves.toEqual({ error: "response_validation_failed" });
      }),
    );
  });

  it("accepts an empty body for a declared null error schema", async () => {
    const ep = epWith(
      async () =>
        new Response("", { headers: { "content-type": "application/json" }, status: 410 }),
      { errors: { 410: v.null() } },
    );
    expect((await caller([entryOf(ep)], null)("/x")).status).toBe(410);
  });
});

describe("declared response declaration validation", () => {
  it("validates status and errors declarations", () => {
    expect(() => epWith(async () => ({ ok: true }), { status: 199 })).toThrow(
      "a body output declares one of 200, 201, 202, 203, 206, 207, 208, and 226",
    );
    expect(() => epWith(async () => ({ ok: true }), { status: 200.5 })).toThrow(
      "a body output declares one of 200, 201, 202, 203, 206, 207, 208, and 226",
    );
    expect(() => epWith(async () => ({ ok: true }), { errors: { 299: v.object({}) } })).toThrow(
      "300 to 599",
    );
    expect(() =>
      epWith(async () => ({ ok: true }), {
        errors: { 404: { description: "", schema: v.object({}) } },
      }),
    ).toThrow("non-empty description");
    expect(() => epWith(async () => ({ ok: true }), { errors: { 404: { nope: true } } })).toThrow(
      "neither a schema nor a raw output",
    );
    expect(() =>
      epWith(async () => ({ ok: true }), {
        errors: { 404: makeSchema(() => ({ ok: true, value: null })) },
      }),
    ).toThrow();
    expect(() =>
      epWith(async () => ({ ok: true }), {
        errors: { 404: v.object({ n: v.coerce.number() }) },
      }),
    ).toThrow();
    expect(() =>
      epWith(async () => ({ ok: true }), {
        errors: { 404: v.object({ f: v.file() }) },
      }),
    ).toThrow();
  });

  it("rejects status and errors beside sse output", () => {
    const events = { tick: v.object({ n: v.number() }) };
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: sse(events),
          path: "/events",
          status: 201,
        } as never,
        emptyTick as never,
      ),
    ).toThrow("beside sse events");
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          errors: { 404: v.object({ error: v.string() }) },
          method: "GET",
          output: sse(events),
          path: "/events",
        } as never,
        emptyTick as never,
      ),
    ).toThrow("beside sse events");
  });
});

describe("declared error info ordering", () => {
  it("sorts error and raw error statuses ascending", () => {
    const endpoint = epWith(async () => ({ ok: true }), {
      errors: {
        500: v.object({ error: v.string() }),
        404: raw("text/plain"),
        409: v.object({ error: v.string() }),
        400: raw("text/html"),
      },
    });
    expect(declaredErrorInfo(endpoint)).toEqual({
      errorHeaders: {},
      errorStatuses: [400, 404, 409, 500],
      noContent: false,
      rawErrorStatuses: [400, 404],
      responseHeaders: [],
    });
  });
});
