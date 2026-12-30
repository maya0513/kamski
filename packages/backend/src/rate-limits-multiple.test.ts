import { describe, expect, it, vi } from "vite-plus/test";
import { createDispatcher, defineEndpoint, json, setClientIp, type Endpoint } from "./index.ts";
import { createMemoryRateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";

function handlerFor(endpoint: Endpoint) {
  return createDispatcher([entryOf(endpoint)], {});
}

function attempt(email: string, ok: boolean, ip?: string): Request {
  const request = new Request("http://localhost/attempt", {
    body: JSON.stringify({ email, ok }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  if (ip !== undefined) {
    setClientIp(request, ip);
  }
  return request;
}

const attemptInput = { body: v.object({ email: v.string(), ok: v.boolean() }) };
const attemptErrors = { 401: v.object({ error: v.literal("invalid_credentials") }) };

async function attemptHandler(input: { body: { ok: boolean } }) {
  return input.body.ok ? { ok: true } : json(401, { error: "invalid_credentials" });
}

function pingFrom(ip: string): Request {
  const request = new Request("http://localhost/ping");
  setClientIp(request, ip);
  return request;
}

describe("independent rate limits", () => {
  it("limits failures by email and by client ip independently", async () => {
    const store = createMemoryRateLimitStore(),
      endpoint = defineEndpoint(
        {
          auth: "public",
          errors: attemptErrors,
          input: attemptInput,
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/attempt",
          rateLimits: [
            {
              count: "failures" as const,
              key: (input) => input.body.email,
              limit: 2,
              resetOnSuccess: true,
              store,
              windowSeconds: 900,
            },
            {
              count: "failures" as const,
              key: "ip" as const,
              limit: 3,
              onMissingIp: "reject" as const,
              resetOnSuccess: true,
              store,
              windowSeconds: 900,
            },
          ],
        },
        attemptHandler,
      ),
      handler = handlerFor(endpoint);
    expect((await handler(attempt("mina@example.com", false, "203.0.113.1"))).status).toBe(401);
    expect((await handler(attempt("mina@example.com", false, "203.0.113.2"))).status).toBe(401);
    expect((await handler(attempt("mina@example.com", true, "203.0.113.3"))).status).toBe(429);
    expect((await handler(attempt("ren@example.com", false, "203.0.113.1"))).status).toBe(401);
    expect((await handler(attempt("sora@example.com", false, "203.0.113.1"))).status).toBe(401);
    expect((await handler(attempt("hana@example.com", true, "203.0.113.1"))).status).toBe(429);
    expect((await handler(attempt("hana@example.com", true, "203.0.113.9"))).status).toBe(200);
  });

  it("consumes every request limit even when another limit denies", async () => {
    const store = createMemoryRateLimitStore(),
      endpoint = defineEndpoint(
        {
          auth: "public",
          input: attemptInput,
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/attempt",
          rateLimits: [
            { key: (input) => input.body.email, limit: 2, store, windowSeconds: 900 },
            {
              key: "ip" as const,
              limit: 1,
              onMissingIp: "reject" as const,
              store,
              windowSeconds: 900,
            },
          ],
        },
        async () => ({ ok: true }),
      ),
      handler = handlerFor(endpoint);
    expect((await handler(attempt("mina@example.com", true, "203.0.113.1"))).status).toBe(200);
    expect((await handler(attempt("mina@example.com", true, "203.0.113.1"))).status).toBe(429);
    expect((await handler(attempt("mina@example.com", true, "203.0.113.2"))).status).toBe(429);
    expect((await handler(attempt("ren@example.com", true, "203.0.113.3"))).status).toBe(200);
  });

  it("answers the longest retry-after among the denying limits", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    try {
      const store = createMemoryRateLimitStore(),
        endpoint = defineEndpoint(
          {
            auth: "public",
            method: "GET",
            output: v.object({ ok: v.boolean() }),
            path: "/ping",
            rateLimits: [
              { key: () => "short", limit: 1, store, windowSeconds: 60 },
              { key: () => "long", limit: 1, store, windowSeconds: 900 },
            ],
          },
          async () => ({ ok: true }),
        ),
        handler = handlerFor(endpoint);
      expect((await handler(new Request("http://localhost/ping"))).status).toBe(200);
      now.mockReturnValue(30_000);
      const blocked = await handler(new Request("http://localhost/ping"));
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("retry-after")).toBe("870");
    } finally {
      now.mockRestore();
    }
  });

  it("keeps same-key declarations in independent buckets", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    try {
      const store = createMemoryRateLimitStore(),
        endpoint = defineEndpoint(
          {
            auth: "public",
            method: "GET",
            output: v.object({ ok: v.boolean() }),
            path: "/ping",
            rateLimits: [
              {
                key: "ip" as const,
                limit: 1,
                onMissingIp: "reject" as const,
                store,
                windowSeconds: 60,
              },
              {
                key: "ip" as const,
                limit: 2,
                onMissingIp: "reject" as const,
                store,
                windowSeconds: 900,
              },
            ],
          },
          async () => ({ ok: true }),
        ),
        handler = handlerFor(endpoint);
      expect((await handler(pingFrom("203.0.113.7"))).status).toBe(200);
      expect((await handler(pingFrom("203.0.113.7"))).status).toBe(429);
      now.mockReturnValue(61_000);
      expect((await handler(pingFrom("203.0.113.7"))).status).toBe(429);
      now.mockReturnValue(901_000);
      expect((await handler(pingFrom("203.0.113.7"))).status).toBe(200);
    } finally {
      now.mockRestore();
    }
  });
});

describe("independent rate limit failure accounting", () => {
  it("records failures to every failure limit and resets only the declaring ones", async () => {
    const store = createMemoryRateLimitStore(),
      endpoint = defineEndpoint(
        {
          auth: "public",
          errors: attemptErrors,
          input: attemptInput,
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/attempt",
          rateLimits: [
            {
              count: "failures" as const,
              key: (input) => input.body.email,
              limit: 2,
              resetOnSuccess: true,
              store,
              windowSeconds: 900,
            },
            {
              count: "failures" as const,
              key: "ip" as const,
              limit: 3,
              onMissingIp: "reject" as const,
              store,
              windowSeconds: 900,
            },
          ],
        },
        attemptHandler,
      ),
      handler = handlerFor(endpoint);
    expect((await handler(attempt("mina@example.com", false, "203.0.113.1"))).status).toBe(401);
    expect((await handler(attempt("mina@example.com", true, "203.0.113.1"))).status).toBe(200);
    expect((await handler(attempt("ren@example.com", false, "203.0.113.1"))).status).toBe(401);
    expect((await handler(attempt("sora@example.com", false, "203.0.113.1"))).status).toBe(401);
    expect((await handler(attempt("hana@example.com", true, "203.0.113.1"))).status).toBe(429);
    expect((await handler(attempt("mina@example.com", false, "203.0.113.2"))).status).toBe(401);
    expect((await handler(attempt("mina@example.com", true, "203.0.113.2"))).status).toBe(200);
  });

  it("does not record a failure for a request the gate denied", async () => {
    const store = createMemoryRateLimitStore(),
      endpoint = defineEndpoint(
        {
          auth: "public",
          errors: attemptErrors,
          input: attemptInput,
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/attempt",
          rateLimits: [
            {
              count: "failures" as const,
              key: (input) => input.body.email,
              limit: 1,
              store,
              windowSeconds: 900,
            },
            {
              key: "ip" as const,
              limit: 1,
              onMissingIp: "reject" as const,
              store,
              windowSeconds: 900,
            },
          ],
        },
        attemptHandler,
      ),
      handler = handlerFor(endpoint);
    expect((await handler(attempt("mina@example.com", false, "203.0.113.1"))).status).toBe(401);
    expect((await handler(attempt("ren@example.com", false, "203.0.113.1"))).status).toBe(429);
    expect((await handler(attempt("ren@example.com", true, "203.0.113.2"))).status).toBe(200);
  });
});

describe("rate limit client ip keys", () => {
  it("shares one bucket for unknown client ips only when declared", async () => {
    const endpoint = defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/ping",
          rateLimits: [
            {
              key: "ip" as const,
              limit: 1,
              onMissingIp: "shared" as const,
              store: createMemoryRateLimitStore(),
              windowSeconds: 60,
            },
          ],
        },
        async () => ({ ok: true }),
      ),
      handler = handlerFor(endpoint),
      known = new Request("http://localhost/ping");
    setClientIp(known, "203.0.113.7");
    expect((await handler(new Request("http://localhost/ping"))).status).toBe(200);
    expect((await handler(new Request("http://localhost/ping"))).status).toBe(429);
    expect((await handler(known)).status).toBe(200);
  });

  it("keys ipv6 clients by their /64 prefix", async () => {
    const endpoint = defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/ping",
          rateLimits: [
            {
              key: "ip" as const,
              limit: 1,
              onMissingIp: "reject" as const,
              store: createMemoryRateLimitStore(),
              windowSeconds: 60,
            },
          ],
        },
        async () => ({ ok: true }),
      ),
      handler = handlerFor(endpoint);
    expect((await handler(pingFrom("2001:db8:1:2::1"))).status).toBe(200);
    expect((await handler(pingFrom("2001:db8:1:2:ffff::99"))).status).toBe(429);
    expect((await handler(pingFrom("2001:db8:1:3::1"))).status).toBe(200);
  });

  it("hands an unknown client ip to a key function as undefined", async () => {
    const seen: (string | undefined)[] = [],
      endpoint = defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/ping",
          rateLimits: [
            {
              key: (_input, _ctx, info) => {
                seen.push(info.clientIp);
                return info.clientIp ?? "unknown-client";
              },
              limit: 1,
              store: createMemoryRateLimitStore(),
              windowSeconds: 60,
            },
          ],
        },
        async () => ({ ok: true }),
      ),
      handler = handlerFor(endpoint);
    expect((await handler(new Request("http://localhost/ping"))).status).toBe(200);
    expect((await handler(new Request("http://localhost/ping"))).status).toBe(429);
    expect(seen).toEqual([undefined, undefined]);
  });
});
