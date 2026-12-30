import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { createMemoryRateLimitStore } from "@kamski-js/stores";
import { queueResponseSetCookie } from "@kamski-js/core/internal";
import {
  createDispatcher,
  defineEndpoint,
  defineRequirement,
  endpointDeclaration,
  json,
  routeDeclarations,
  withResponse,
} from "./index.ts";
import { entryOf, okHandler } from "./dispatch.test-helpers.ts";

const output = v.object({ ok: v.boolean() });

describe("requirement instance identity at declaration", () => {
  it("distinguishes an instance mismatch from a missing dependency", () => {
    const base = defineRequirement<number, unknown>("base", () => ({ ok: true, value: 1 })),
      namesake = defineRequirement<number, unknown>("base", () => ({ ok: true, value: 2 })),
      dependent = defineRequirement("dependent", [base], (_request, _ctx, [value]) => ({
        ok: true,
        value,
      }));
    expect(() =>
      defineEndpoint(
        { auth: { requires: [namesake, dependent] }, method: "GET", output, path: "/mismatch" },
        okHandler,
      ),
    ).toThrow("instance mismatch");
    expect(() =>
      defineEndpoint(
        { auth: { requires: [dependent] }, method: "GET", output, path: "/missing" },
        okHandler,
      ),
    ).toThrow("is not listed in auth.requires");
    expect(() =>
      defineEndpoint(
        { auth: { requires: [dependent, base] }, method: "GET", output, path: "/order" },
        okHandler,
      ),
    ).toThrow("does not appear before it in auth.requires");
  });
});

describe("declaration introspection", () => {
  it("reads a declaration back as plain data without live stores or callbacks", () => {
    const store = createMemoryRateLimitStore(),
      base = defineRequirement<number, unknown>("base", () => ({ ok: true, value: 1 })),
      dependent = defineRequirement("dependent", [base], (_request, _ctx, [value]) => ({
        ok: true,
        value,
      })),
      endpoint = defineEndpoint(
        {
          auth: { requires: [base, dependent] },
          cors: {
            credentials: true,
            exposeHeaders: ["retry-after", "x-trace"],
            maxAge: 60,
            origins: ["https://partner.example"],
          },
          errors: { 409: v.object({ error: v.literal("conflict") }) },
          input: {
            body: v.object({ name: v.string() }),
            headers: v.object({ "x-trace": v.optional(v.string()) }),
            params: v.object({ id: v.string() }),
            query: v.object({ n: v.coerce.number() }),
          },
          invalidates: [],
          method: "POST",
          output,
          path: "/things/[id]",
          rateLimits: [
            { key: "ip", limit: 5, onMissingIp: "reject", store, windowSeconds: 60 },
            {
              count: "failures",
              key: () => "custom",
              limit: 3,
              resetOnSuccess: true,
              store: () => store,
              windowSeconds: 30,
            },
          ],
          responseHeaders: { "x-trace": { required: true } },
          status: 201,
        },
        okHandler,
      ),
      data = endpointDeclaration(endpoint);
    expect(data.method).toBe("POST");
    expect(data.path).toBe("/things/[id]");
    expect(data.status).toBe(201);
    expect(data.auth).toEqual({
      kind: "required",
      requirements: [
        { dependsOn: [], name: "base" },
        { dependsOn: ["base"], name: "dependent" },
      ],
    });
    expect(data.input.params).toEqual({
      kind: "object",
      shape: { id: { kind: "string" } },
    });
    expect(data.body.kind).toBe("json");
    expect(data.output.kind).toBe("json");
    expect(data.errors).toEqual([
      {
        description: {
          kind: "object",
          shape: { error: { kind: "literal", value: "conflict" } },
        },
        headers: null,
        status: 409,
      },
      {
        description: {
          kind: "object",
          shape: { error: { kind: "literal", value: "rate_limited" } },
        },
        headers: null,
        status: 429,
      },
    ]);
    expect(data.responseHeaders).toEqual({ "x-trace": { required: true } });
    expect(data.rateLimits[0]).toMatchObject({
      key: "ip",
      limit: 5,
      onMissingIp: "reject",
      store: { kind: "store", scope: "process" },
      windowSeconds: 60,
    });
    expect(data.rateLimits[1]).toMatchObject({
      count: "failures",
      key: "custom",
      resetOnSuccess: true,
      store: { kind: "ctx" },
    });
    expect(data.cors).toMatchObject({
      credentials: true,
      maxAge: 60,
      origins: ["https://partner.example"],
    });
    expect(data.idempotency).toBeNull();
    expect(data.webhook).toBeNull();
    expect(JSON.parse(JSON.stringify(data))).toEqual(data);
  });

  it("returns copies that cannot reach back into the declaration", () => {
    const endpoint = defineEndpoint(
        {
          auth: "public",
          cors: { origins: ["https://partner.example"] },
          method: "GET",
          output,
          path: "/plain",
        },
        okHandler,
      ),
      first = endpointDeclaration(endpoint);
    first.cors?.origins.push("https://evil.example");
    expect(endpointDeclaration(endpoint).cors?.origins).toEqual(["https://partner.example"]);
    expect(endpointDeclaration(endpoint).auth).toEqual({ kind: "public" });
  });

  it("exposes declarations from route entries and from the dispatcher", () => {
    const endpoint = defineEndpoint(
        { auth: "public", method: "GET", output, path: "/health" },
        okHandler,
      ),
      entries = [entryOf(endpoint)],
      dispatch = createDispatcher(entries, null);
    expect(routeDeclarations(entries).map((data) => data.path)).toEqual(["/health"]);
    expect(dispatch.declarations.map((data) => data.path)).toEqual(["/health"]);
  });
});

describe("dispatch order", () => {
  const deny = defineRequirement<never, unknown>("deny", () => ({
    ok: false,
    response: json(401, { error: "unauthorized" }),
  }));

  it("answers authentication before input validation, and the body cap before both", async () => {
    const endpoint = defineEndpoint(
        {
          auth: { requires: [deny] },
          input: { body: v.object({ name: v.string() }) },
          invalidates: [],
          method: "POST",
          output,
          path: "/guarded",
        },
        okHandler,
      ),
      dispatch = createDispatcher([entryOf(endpoint)], null, { maxBodyBytes: 10 }),
      invalid = await dispatch(
        new Request("http://localhost/guarded", {
          body: JSON.stringify({ name: 1 }),
          headers: { "content-type": "application/json" },
          method: "POST",
        }),
      );
    expect(invalid.status).toBe(401);
    const tooLarge = await dispatch(
      new Request("http://localhost/guarded", {
        body: JSON.stringify({ name: "a much longer name" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    );
    expect(tooLarge.status).toBe(413);
  });

  it("attaches requirement cookies to validation and handler failure responses", async () => {
    const renew = defineRequirement<boolean, unknown>("renew", (request) => {
        queueResponseSetCookie(request, "renewed=1; Path=/");
        return { ok: true, value: true };
      }),
      endpoint = defineEndpoint(
        {
          auth: { requires: [renew] },
          input: { query: v.object({ n: v.coerce.number() }) },
          method: "GET",
          output,
          path: "/renewed",
        },
        (input) =>
          input.query.n > 0
            ? withResponse({ ok: true }, { setCookie: "seen=1; Path=/" })
            : (() => {
                throw new Error("boom");
              })(),
      ),
      dispatch = createDispatcher([entryOf(endpoint)], null),
      invalid = await dispatch(new Request("http://localhost/renewed?n=nope"));
    expect(invalid.status).toBe(400);
    expect(invalid.headers.getSetCookie()).toEqual(["renewed=1; Path=/"]);
    const failed = await dispatch(new Request("http://localhost/renewed?n=0"));
    expect(failed.status).toBe(500);
    expect(failed.headers.getSetCookie()).toEqual(["renewed=1; Path=/"]);
    const ok = await dispatch(new Request("http://localhost/renewed?n=1"));
    expect(ok.headers.getSetCookie()).toContain("renewed=1; Path=/");
    expect(ok.headers.getSetCookie()).toContain("seen=1; Path=/");
  });
});

describe("store failure handling", () => {
  it("answers 500 without running the handler when a rate limit store fails", async () => {
    let ran = false;
    const store = {
        ...createMemoryRateLimitStore(),
        consume: async (): Promise<never> => {
          throw new Error("store down");
        },
      },
      endpoint = defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output,
          path: "/limited",
          rateLimits: [{ key: "ip", limit: 1, onMissingIp: "shared", store, windowSeconds: 60 }],
        },
        async () => {
          ran = true;
          return { ok: true };
        },
      ),
      dispatch = createDispatcher([entryOf(endpoint)], null),
      response = await dispatch(new Request("http://localhost/limited"));
    expect(response.status).toBe(500);
    expect(ran).toBe(false);
  });
});
