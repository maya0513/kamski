import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  createMemoryEndpointIdempotencyStore,
  defineEndpoint,
  defineRequirement,
  type Endpoint,
} from "./index.ts";
import { applyCorsActualHeaders } from "./endpoints/cors.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";

const PARTNER = "https://partner.example";

function productsEndpoint(handler: () => unknown = () => ({ ok: true })): Endpoint {
  return defineEndpoint(
    {
      auth: "public",
      cors: {
        credentials: true,
        exposeHeaders: ["x-total-count"],
        maxAge: 600,
        origins: [PARTNER],
      },
      method: "GET",
      output: v.object({ ok: v.boolean() }),
      path: "/api/products",
      responseHeaders: { "x-total-count": "Total products" },
    },
    async () => handler() as never,
  );
}

function dispatchOf(endpoints: Endpoint[]): (request: Request) => Promise<Response> {
  return createDispatcher(
    endpoints.map((endpoint) => entryOf(endpoint)),
    null,
  );
}

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

interface PreflightOptions {
  headers?: Record<string, string>;
  method: string;
  origin: string;
}

function preflight(path: string, options: PreflightOptions): Request {
  return request(path, {
    headers: {
      "access-control-request-method": options.method,
      origin: options.origin,
      ...options.headers,
    },
    method: "OPTIONS",
  });
}

describe("cors preflight", () => {
  it("answers from the declaration with derived methods and headers", async () => {
    const create = defineEndpoint(
      {
        auth: "public",
        cors: { maxAge: 0, origins: [PARTNER] },
        input: {
          body: v.object({ name: v.string() }),
          headers: v.object({ "x-api-key": v.string() }),
        },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/api/products",
      },
      async () => ({ ok: true }),
    );
    const dispatch = dispatchOf([productsEndpoint(), create]);
    const response = await dispatch(
      preflight("/api/products", {
        headers: { "access-control-request-headers": "content-type, x-api-key, accept" },
        method: "POST",
        origin: PARTNER,
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(PARTNER);
    expect(response.headers.get("access-control-allow-methods")).toBe("GET, POST");
    expect(response.headers.get("access-control-allow-headers")).toBe(
      "content-type, x-api-key, x-kamski-transport",
    );
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    expect(response.headers.get("access-control-max-age")).toBe("0");
    expect(response.headers.get("access-control-expose-headers")).toBeNull();
    expect(response.headers.get("vary")).toContain("Access-Control-Request-Method");
    const credentialed = await dispatch(
      preflight("/api/products", { method: "GET", origin: PARTNER }),
    );
    expect(credentialed.headers.get("access-control-allow-credentials")).toBe("true");
    expect(credentialed.headers.get("access-control-max-age")).toBe("600");
    expect(credentialed.headers.get("access-control-allow-headers")).toBe("x-kamski-transport");
  });

  it("derives requirement and idempotency headers into allowHeaders", async () => {
    const bearer = defineRequirement("bearer", () => ({ ok: true as const, value: true }), {
      openapi: { headerParameter: { name: "authorization" } },
    });
    const endpoint = defineEndpoint(
      {
        auth: { requires: [bearer] },
        cors: { origins: ["*"] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/api/me",
      },
      async () => ({ ok: true }),
    );
    const response = await dispatchOf([endpoint])(
      preflight("/api/me", {
        headers: { "access-control-request-headers": "authorization" },
        method: "GET",
        origin: "https://any.example",
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-headers")).toBe(
      "authorization, x-kamski-transport",
    );
    expect(response.headers.get("access-control-max-age")).toBeNull();
  });

  it("refuses undeclared origins, methods, and headers without allow headers", async () => {
    let handled = 0;
    const dispatch = dispatchOf([
      productsEndpoint(() => {
        handled += 1;
        return { ok: true };
      }),
    ]);
    const attempts = [
      preflight("/api/products", { method: "GET", origin: "https://evil.example" }),
      preflight("/api/products", { method: "DELETE", origin: PARTNER }),
      preflight("/api/products", {
        headers: { "access-control-request-headers": "x-secret" },
        method: "GET",
        origin: PARTNER,
      }),
      preflight("/api/products", { method: "get", origin: PARTNER }),
    ];
    const responses = await Promise.all(attempts.map(async (attempt) => dispatch(attempt)));
    const bodies = await Promise.all(responses.map(async (response) => response.json()));
    for (const [index, response] of responses.entries()) {
      expect(response.status).toBe(403);
      expect(bodies[index]).toEqual({ error: "cors_forbidden" });
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(response.headers.get("vary")).toContain("Origin");
    }
    expect(handled).toBe(0);
    const unknown = await dispatch(preflight("/api/nope", { method: "GET", origin: PARTNER }));
    expect(unknown.status).toBe(404);
  });

  it("refuses preflight to an endpoint without a cors declaration", async () => {
    const plain = defineEndpoint(
      {
        auth: "public",
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/api/plain",
      },
      async () => ({ ok: true }),
    );
    const response = await dispatchOf([plain])(
      preflight("/api/plain", { method: "POST", origin: PARTNER }),
    );
    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("cors actual requests", () => {
  it("decorates allowed responses and exposes declared headers", async () => {
    const dispatch = dispatchOf([productsEndpoint()]);
    const response = await dispatch(request("/api/products", { headers: { origin: PARTNER } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(PARTNER);
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
    expect(response.headers.get("access-control-expose-headers")).toBe("x-total-count");
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("refuses a disallowed origin before the handler and names it uniformly", async () => {
    let handled = 0;
    const dispatch = dispatchOf([
      productsEndpoint(() => {
        handled += 1;
        return { ok: true };
      }),
    ]);
    const responses = await Promise.all(
      ["https://evil.example", "null", "not a url"].map(async (origin) =>
        dispatch(request("/api/products", { headers: { origin } })),
      ),
    );
    const bodies = await Promise.all(responses.map(async (response) => response.json()));
    for (const [index, response] of responses.entries()) {
      expect(response.status).toBe(403);
      expect(bodies[index]).toEqual({ error: "cors_forbidden" });
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(response.headers.get("vary")).toBe("Origin");
    }
    expect(handled).toBe(0);
  });

  it("lets same-origin and origin-less requests run without allow headers", async () => {
    const dispatch = dispatchOf([productsEndpoint()]);
    const sameOrigin = await dispatch(
      request("/api/products", { headers: { origin: "http://localhost" } }),
    );
    expect(sameOrigin.status).toBe(200);
    expect(sameOrigin.headers.get("access-control-allow-origin")).toBeNull();
    expect(sameOrigin.headers.get("vary")).toBe("Origin");
    const noOrigin = await dispatch(request("/api/products"));
    expect(noOrigin.status).toBe(200);
    expect(noOrigin.headers.get("access-control-allow-origin")).toBeNull();
    expect(noOrigin.headers.get("vary")).toBe("Origin");
  });

  it("answers a wildcard declaration with * and no credentials header", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        cors: { origins: ["*"] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/api/public",
      },
      async () => ({ ok: true }),
    );
    const response = await dispatchOf([endpoint])(
      request("/api/public", { headers: { origin: "https://any.example" } }),
    );
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("decorates error responses so cross-origin code can read them", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        cors: { origins: [PARTNER] },
        input: { query: v.object({ page: v.coerce.number({ min: 1 }) }) },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/api/search",
      },
      async () => ({ ok: true }),
    );
    const response = await dispatchOf([endpoint])(
      request("/api/search?page=0", { headers: { origin: PARTNER } }),
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("access-control-allow-origin")).toBe(PARTNER);
  });

  it("leaves endpoints without cors and explicit OPTIONS endpoints alone", async () => {
    const plain = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/api/plain",
      },
      async () => ({ ok: true }),
    );
    const options = defineEndpoint(
      {
        auth: "public",
        method: "OPTIONS",
        output: v.object({ ok: v.boolean() }),
        path: "/api/plain",
      },
      async () => ({ ok: true }),
    );
    const dispatch = dispatchOf([plain, options]);
    const crossOrigin = await dispatch(
      request("/api/plain", { headers: { origin: "https://evil.example" } }),
    );
    expect(crossOrigin.status).toBe(200);
    expect(crossOrigin.headers.get("access-control-allow-origin")).toBeNull();
    expect(crossOrigin.headers.get("vary")).toBeNull();
    const actualOptions = await dispatch(
      request("/api/plain", { headers: { origin: PARTNER }, method: "OPTIONS" }),
    );
    expect(actualOptions.status).toBe(200);
  });
});

describe("cors coverage edges", () => {
  it("derives the idempotency key header and notifies hooks for preflight", async () => {
    const store = createMemoryEndpointIdempotencyStore();
    const endpoint = defineEndpoint(
      {
        auth: "public",
        cors: { origins: [PARTNER] },
        idempotency: {
          maxStoredResponseBytes: 65_536,
          principal: () => "user-1",
          retainCompletedMs: 86_400_000,
          retainPendingMs: 60_000,
          store: () => store,
        },
        input: { body: v.object({ name: v.string() }) },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/api/orders",
      },
      async () => ({ ok: true }),
    );
    const seen: string[] = [];
    const dispatch = createDispatcher([entryOf(endpoint)], null, {
      hooks: {
        onRequest: () => seen.push("request"),
        onResponse: () => seen.push("response"),
      },
    });
    const response = await dispatch(
      preflight("/api/orders", {
        headers: { "access-control-request-headers": "content-type, idempotency-key" },
        method: "POST",
        origin: PARTNER,
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-headers")).toBe(
      "content-type, idempotency-key, x-kamski-transport",
    );
    expect(seen).toEqual(["request", "response"]);
  });

  it("merges into an existing Vary header without duplicating Origin", () => {
    const endpoint = productsEndpoint();
    const requestWithOrigin = request("/api/products", { headers: { origin: PARTNER } });
    const merged = new Headers({ vary: "Accept-Encoding" });
    applyCorsActualHeaders(merged, endpoint, requestWithOrigin);
    expect(merged.get("vary")).toBe("Accept-Encoding, Origin");
    const present = new Headers({ vary: "origin" });
    applyCorsActualHeaders(present, endpoint, requestWithOrigin);
    expect(present.get("vary")).toBe("origin");
    const star = new Headers({ vary: "*" });
    applyCorsActualHeaders(star, endpoint, requestWithOrigin);
    expect(star.get("vary")).toBe("*");
  });
});

describe("cors derived header edges", () => {
  it("deduplicates derived headers and skips requirements without header parameters", async () => {
    const plain = defineRequirement("plain", () => ({ ok: true as const, value: true }));
    const endpoint = defineEndpoint(
      {
        auth: { requires: [plain] },
        cors: { origins: [PARTNER] },
        input: {
          body: v.object({ name: v.string() }),
          headers: v.object({ "content-type": v.string() }),
        },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/api/dedupe",
      },
      async () => ({ ok: true }),
    );
    const response = await dispatchOf([endpoint])(
      preflight("/api/dedupe", { method: "POST", origin: PARTNER }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-headers")).toBe(
      "content-type, x-kamski-transport",
    );
  });
});
