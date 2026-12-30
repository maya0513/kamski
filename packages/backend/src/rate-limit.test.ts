import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import {
  createDispatcher,
  defineEndpoint,
  json,
  raw,
  setClientIp,
  type Endpoint,
} from "./index.ts";
import { createMemoryRateLimitStore, type RateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";
import { cookiePair, manager } from "./session.test-helpers.ts";

function handlerFor(endpoint: Endpoint, ctx: unknown = {}) {
  return createDispatcher([entryOf(endpoint)], ctx);
}

function post(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
}

describe("rateLimits declaration", () => {
  it("counts requests by an input key and answers the declared 429", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(100_000);
    try {
      let calls = 0;
      const endpoint = defineEndpoint(
        {
          auth: "public",
          errors: { 409: v.object({ error: v.literal("conflict") }) },
          input: { body: v.object({ email: v.string() }) },
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/submit",
          rateLimits: [
            {
              key: (input) => input.body.email.trim().toLowerCase(),
              limit: 2,
              store: createMemoryRateLimitStore(),
              windowSeconds: 60,
            },
          ],
        },
        async () => {
          calls += 1;
          return { ok: true };
        },
      );
      expectTypeOf<NonNullable<typeof endpoint.__types>["errors"]>().toExtend<{
        409: unknown;
        429: { schema: { readonly _output?: { error: "rate_limited" } } };
      }>();
      expect(Object.keys(endpoint.errors)).toEqual(["409", "429"]);
      const handler = handlerFor(endpoint);
      expect((await handler(post("/submit", { email: " Mina@Example.com " }))).status).toBe(200);
      expect((await handler(post("/submit", { email: "mina@example.com" }))).status).toBe(200);
      now.mockReturnValue(130_000);
      const blocked = await handler(post("/submit", { email: "mina@example.com" }));
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("retry-after")).toBe("30");
      expect(blocked.headers.get("x-kamski-declared-error")).toBe("1");
      await expect(blocked.json()).resolves.toEqual({ error: "rate_limited" });
      expect(calls).toBe(2);
      expect((await handler(post("/submit", { email: "ren@example.com" }))).status).toBe(200);
      now.mockReturnValue(160_000);
      expect((await handler(post("/submit", { email: "mina@example.com" }))).status).toBe(200);
    } finally {
      now.mockRestore();
    }
  });

  it("keys by the attached client ip and ignores forwarding headers", async () => {
    const endpoint = defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/ping",
          rateLimits: [
            {
              key: "ip",
              onMissingIp: "reject" as const,
              limit: 1,
              store: createMemoryRateLimitStore(),
              windowSeconds: 60,
            },
          ],
        },
        async () => ({ ok: true }),
      ),
      handler = handlerFor(endpoint),
      first = new Request("http://localhost/ping", {
        headers: { "x-forwarded-for": "198.51.100.99" },
      });
    setClientIp(first, "203.0.113.7");
    expect((await handler(first)).status).toBe(200);
    const again = new Request("http://localhost/ping");
    setClientIp(again, "203.0.113.7");
    expect((await handler(again)).status).toBe(429);
    const other = new Request("http://localhost/ping");
    setClientIp(other, "203.0.113.8");
    expect((await handler(other)).status).toBe(200);
    const spoofed = new Request("http://localhost/ping", {
      headers: { "x-forwarded-for": "203.0.113.9", "cf-connecting-ip": "203.0.113.9" },
    });
    const rejected = await handler(spoofed);
    expect(rejected.status).toBe(429);
    expect(rejected.headers.get("retry-after")).toBe("60");
  });

  it("keys by the verified session without storing the session id", async () => {
    const sessions = manager(),
      store = createMemoryRateLimitStore(),
      seenKeys: string[] = [],
      recordingStore: RateLimitStore = {
        scope: "process",
        consume: async (key, options) => {
          seenKeys.push(key);
          return store.consume(key, options);
        },
        peek: async (key, options) => store.peek(key, options),
        record: async (key, options) => store.record(key, options),
        reset: async (key) => store.reset(key),
      },
      endpoint = defineEndpoint(
        {
          auth: { requires: [sessions.sessionRequirement()] },
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/me",
          rateLimits: [{ key: "session", limit: 1, store: recordingStore, windowSeconds: 60 }],
        },
        async () => ({ ok: true }),
      ),
      handler = handlerFor(endpoint),
      first = await sessions.createSession({ userId: "u-1" }),
      second = await sessions.createSession({ userId: "u-2" }),
      firstRequest = (): Request =>
        new Request("http://localhost/me", { headers: { cookie: cookiePair(first.setCookie) } }),
      secondRequest = new Request("http://localhost/me", {
        headers: { cookie: cookiePair(second.setCookie) },
      });
    expect((await handler(firstRequest())).status).toBe(200);
    expect((await handler(firstRequest())).status).toBe(429);
    expect((await handler(secondRequest)).status).toBe(200);
    expect(seenKeys).toHaveLength(3);
    expect(seenKeys[0]).not.toContain(first.session.id);
    expect(seenKeys[0]).toContain("session");
    expect(seenKeys[0]?.slice(-64)).toMatch(/^[0-9a-f]{64}$/u);
  });
});

describe("rateLimits key and store resolution", () => {
  it("resolves the store and a composite key from ctx and the key info", async () => {
    interface Ctx {
      store: RateLimitStore;
    }
    const ctx: Ctx = { store: createMemoryRateLimitStore() },
      endpoint = defineEndpoint(
        {
          auth: "public",
          input: { body: v.object({ email: v.string() }) },
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/composite",
          rateLimits: [
            {
              key: (input, _ctx: Readonly<Ctx>, info) =>
                `${info.clientIp ?? "none"}:${input.body.email}`,
              limit: 1,
              store: (context: Readonly<Ctx>) => context.store,
              windowSeconds: 60,
            },
          ],
        },
        async (_input, _ctx: Readonly<Ctx>) => ({ ok: true }),
      ),
      handler = handlerFor(endpoint, ctx),
      request = post("/composite", { email: "mina@example.com" });
    setClientIp(request, "203.0.113.7");
    expect((await handler(request)).status).toBe(200);
    const again = post("/composite", { email: "mina@example.com" });
    setClientIp(again, "203.0.113.8");
    expect((await handler(again)).status).toBe(200);
  });

  it("limits a raw output endpoint", async () => {
    const endpoint = defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: raw(["text/plain"]),
          path: "/raw",
          rateLimits: [
            {
              key: () => "fixed",
              limit: 1,
              store: createMemoryRateLimitStore(),
              windowSeconds: 60,
            },
          ],
        },
        async () =>
          new Response("hello", { headers: { "content-type": "text/plain" }, status: 200 }),
      ),
      handler = handlerFor(endpoint);
    expect((await handler(new Request("http://localhost/raw"))).status).toBe(200);
    expect((await handler(new Request("http://localhost/raw"))).status).toBe(429);
  });

  it("does not count validation or requirement failures", async () => {
    const sessions = manager(),
      endpoint = defineEndpoint(
        {
          auth: { requires: [sessions.sessionRequirement()] },
          input: { query: v.object({ q: v.string() }) },
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/guarded",
          rateLimits: [
            {
              key: () => "fixed",
              limit: 1,
              store: createMemoryRateLimitStore(),
              windowSeconds: 60,
            },
          ],
        },
        async () => ({ ok: true }),
      ),
      handler = handlerFor(endpoint),
      session = await sessions.createSession({ userId: "u-1" }),
      cookie = cookiePair(session.setCookie);
    const rejected = await Promise.all([
      handler(new Request("http://localhost/guarded?q=x")),
      handler(new Request("http://localhost/guarded?q=x")),
      handler(new Request("http://localhost/guarded?q=x")),
      handler(new Request("http://localhost/guarded", { headers: { cookie } })),
      handler(new Request("http://localhost/guarded", { headers: { cookie } })),
      handler(new Request("http://localhost/guarded", { headers: { cookie } })),
    ]);
    expect(rejected.map((response) => response.status)).toEqual([401, 401, 401, 400, 400, 400]);
    expect(
      (await handler(new Request("http://localhost/guarded?q=x", { headers: { cookie } }))).status,
    ).toBe(200);
    expect(
      (await handler(new Request("http://localhost/guarded?q=x", { headers: { cookie } }))).status,
    ).toBe(429);
  });
});

function failureEndpoint(options: { resetOnSuccess?: boolean }) {
  return defineEndpoint(
    {
      auth: "public",
      errors: { 401: v.object({ error: v.literal("invalid_credentials") }) },
      input: { body: v.object({ email: v.string(), ok: v.boolean() }) },
      invalidates: [],
      method: "POST",
      output: v.object({ ok: v.boolean() }),
      path: "/attempt",
      rateLimits: [
        {
          count: "failures" as const,
          key: (input) => input.body.email,
          limit: 2,
          resetOnSuccess: options.resetOnSuccess,
          store: createMemoryRateLimitStore(),
          windowSeconds: 900,
        },
      ],
      status: 201,
    },
    async (input) => {
      if (input.body.email === "boom@example.com" && !input.body.ok) {
        throw new Error("authenticate failed");
      }
      return input.body.ok ? { ok: true } : json(401, { error: "invalid_credentials" });
    },
  );
}

describe("rateLimits failure counting", () => {
  it("counts declared failures only and clears the window on success", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    try {
      const handler = handlerFor(failureEndpoint({ resetOnSuccess: true })),
        attempt = async (email: string, ok: boolean): Promise<Response> =>
          handler(post("/attempt", { email, ok }));
      expect((await attempt("mina@example.com", false)).status).toBe(401);
      expect((await attempt("mina@example.com", true)).status).toBe(201);
      expect((await attempt("mina@example.com", false)).status).toBe(401);
      expect((await attempt("mina@example.com", false)).status).toBe(401);
      now.mockReturnValue(60_000);
      const blocked = await attempt("mina@example.com", true);
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("retry-after")).toBe("840");
      now.mockReturnValue(120_000);
      const stillBlocked = await attempt("mina@example.com", true);
      expect(stillBlocked.headers.get("retry-after")).toBe("780");
      expect((await attempt("ren@example.com", true)).status).toBe(201);
      now.mockReturnValue(900_000);
      expect((await attempt("mina@example.com", true)).status).toBe(201);
    } finally {
      now.mockRestore();
    }
  });

  it("keeps failures across a success without resetOnSuccess and ignores handler errors", async () => {
    const handler = handlerFor(failureEndpoint({})),
      attempt = async (email: string, ok: boolean): Promise<Response> =>
        handler(post("/attempt", { email, ok }));
    expect((await attempt("mina@example.com", false)).status).toBe(401);
    expect((await attempt("mina@example.com", true)).status).toBe(201);
    expect((await attempt("mina@example.com", false)).status).toBe(401);
    expect((await attempt("mina@example.com", true)).status).toBe(429);
    expect((await attempt("boom@example.com", false)).status).toBe(500);
    expect((await attempt("boom@example.com", false)).status).toBe(500);
    expect((await attempt("boom@example.com", true)).status).toBe(201);
  });
});

describe("rateLimits settle counting", () => {
  it("does not record declared failures under request counting", async () => {
    const inner = createMemoryRateLimitStore();
    let records = 0;
    const store: RateLimitStore = {
      ...inner,
      record: async (key, options) => {
        records += 1;
        await inner.record(key, options);
      },
    };
    const endpoint = defineEndpoint(
      {
        auth: "public",
        errors: { 409: v.object({ error: v.literal("conflict") }) },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/settle",
        rateLimits: [{ count: "requests", key: () => "fixed", limit: 5, store, windowSeconds: 60 }],
      },
      async () => json(409, { error: "conflict" }),
    );
    const response = await handlerFor(endpoint)(post("/settle", {}));
    expect(response.status).toBe(409);
    expect(records).toBe(0);
  });
});
