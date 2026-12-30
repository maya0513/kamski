import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, endpointDeclaration } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { apiRouteDataFromDeclarations } from "./client/api-routes.ts";
import { requestMayUseCache, responseMayBeCached } from "./routing/page-cache.ts";

const declaration = {
  tags: ["books"],
  ttlMs: 60_000,
  varyHeaders: [],
  varyQuery: [],
};

describe("page cache and CSP nonce collision", () => {
  it("refuses to store a response carrying a per-request nonce", () => {
    const plain = new Response("<html></html>", {
      headers: { "content-security-policy": "default-src 'self'; script-src 'self'" },
    });
    expect(responseMayBeCached(plain)).toBe(true);
    const nonced = new Response('<html><script nonce="abc"></script></html>', {
      headers: {
        "content-security-policy": "default-src 'self'; script-src 'self' 'nonce-abc'",
      },
    });
    expect(responseMayBeCached(nonced)).toBe(false);
  });

  it("stores only successful responses without cookies or private cache directives", () => {
    expect(responseMayBeCached(new Response("ok"))).toBe(true);
    expect(responseMayBeCached(new Response("missing", { status: 404 }))).toBe(false);
    expect(responseMayBeCached(new Response("broken", { status: 500 }))).toBe(false);
    expect(
      responseMayBeCached(new Response("ok", { headers: { "set-cookie": "a=b; Path=/" } })),
    ).toBe(false);
    expect(
      responseMayBeCached(new Response("ok", { headers: { "cache-control": "no-store" } })),
    ).toBe(false);
    expect(
      responseMayBeCached(
        new Response("ok", { headers: { "cache-control": "private, max-age=60" } }),
      ),
    ).toBe(false);
    expect(
      responseMayBeCached(new Response("ok", { headers: { "cache-control": "public" } })),
    ).toBe(true);
  });

  it("keeps the cache inert while a nonce source is configured", () => {
    const request = new Request("http://localhost/books");
    expect(requestMayUseCache(request, declaration)).toBe(true);
    expect(requestMayUseCache(request, declaration, { nonceSource: false })).toBe(true);
    expect(requestMayUseCache(request, declaration, { nonceSource: true })).toBe(false);
  });
});

describe("generated client data from backend introspection", () => {
  it("derives route data from declaration data alone", () => {
    const routes = apiRouteDataFromDeclarations([
      {
        body: { description: null, kind: "multipart" },
        cors: {
          credentials: true,
          exposeHeaders: [],
          maxAge: null,
          origins: ["https://a.example"],
        },
        errors: [
          {
            description: { contentTypes: ["image/svg+xml"], kind: "raw" },
            headers: { etag: { required: false } },
            status: 409,
          },
          { description: null, headers: null, status: 401 },
        ],
        idempotency: { retainCompletedMs: 1000 },
        method: "POST",
        output: { kind: "no-content" },
        path: "/api/orders",
        responseHeaders: { etag: { required: true }, "x-note": { required: false } },
        webhook: null,
      },
      {
        body: { description: null, kind: "none" },
        cors: null,
        errors: [],
        idempotency: null,
        method: "GET",
        output: { kind: "sse" },
        path: "/api/events",
        responseHeaders: {},
        webhook: null,
      },
      {
        body: { description: null, kind: "json" },
        cors: null,
        errors: [],
        idempotency: null,
        method: "POST",
        output: { kind: "json" },
        path: "/webhooks/payment",
        responseHeaders: {},
        webhook: { contentType: "application/json", signatureHeader: "x-signature" },
      },
      {
        body: { description: null, kind: "none" },
        cors: null,
        errors: [],
        idempotency: null,
        method: "GET",
        output: { kind: "socket" },
        path: "/api/echo",
        responseHeaders: {},
        webhook: null,
      },
    ]);
    expect(routes).toEqual([
      {
        cors: { credentials: true },
        errorHeaders: { 409: [{ name: "etag", required: false }] },
        errorStatuses: [409, 401],
        idempotency: true,
        key: "POST /api/orders",
        method: "POST",
        multipart: true,
        noContent: true,
        path: "/api/orders",
        rawErrorStatuses: [409],
        responseHeaders: [
          { name: "etag", required: true },
          { name: "x-note", required: false },
        ],
      },
      { key: "GET /api/events", method: "GET", path: "/api/events", sse: true },
      { key: "POST /webhooks/payment", method: "POST", path: "/webhooks/payment", webhook: true },
      { key: "GET /api/echo", method: "GET", path: "/api/echo", socket: true },
    ]);
  });

  it("copies values so later declaration mutation cannot rewrite route data", () => {
    const errors = [{ description: null, headers: null, status: 401 }],
      routes = apiRouteDataFromDeclarations([
        {
          body: { description: null, kind: "json" },
          cors: { credentials: false, exposeHeaders: [], maxAge: null, origins: [] },
          errors,
          idempotency: null,
          method: "POST",
          output: { kind: "json" },
          path: "/api/login",
          responseHeaders: {},
          webhook: null,
        },
      ]);
    errors.push({ description: null, headers: null, status: 500 });
    expect(routes[0]?.errorStatuses).toEqual([401]);
    expect(routes[0]?.cors).toEqual({ credentials: false });
  });

  it("accepts backend introspection output without a parallel metadata shape", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        errors: { 404: v.object({ error: v.literal("gone") }) },
        input: { params: v.object({ id: v.string() }) },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/api/things/[id]",
      },
      async () => {
        await Promise.resolve();
        return { ok: true };
      },
    );
    expect(apiRouteDataFromDeclarations([endpointDeclaration(endpoint)])).toEqual([
      {
        errorStatuses: [404],
        key: "GET /api/things/[id]",
        method: "GET",
        path: "/api/things/[id]",
        transport: ["fetch"],
      },
    ]);
  });
});
