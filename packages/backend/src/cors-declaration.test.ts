import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, defineRequirement, socket, sse, type Endpoint } from "./index.ts";
import { createMemoryRateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";

function declare(extra: Record<string, unknown>): Endpoint {
  return defineEndpoint(
    {
      auth: "public",
      method: "GET",
      output: v.object({ ok: v.boolean() }),
      path: "/api/products",
      ...extra,
    } as never,
    (async () => ({ ok: true })) as never,
  );
}

function requirement(kind: "csrf" | "session"): Record<string, unknown> {
  return {
    ...defineRequirement(kind, () => ({ ok: true as const, value: true })),
    kamskiKind: kind,
  };
}

describe("cors declaration", () => {
  it("carries the normalized declaration and leaves other endpoints unflagged", () => {
    const endpoint = declare({
      cors: {
        credentials: true,
        exposeHeaders: ["X-Total-Count", "x-request-id"],
        maxAge: 600,
        origins: ["https://partner.example", "http://localhost:3000"],
      },
      responseHeaders: { "x-total-count": "Total products" },
    });
    expect(endpoint.cors).toEqual({
      credentials: true,
      exposeHeaders: ["x-total-count", "x-request-id"],
      maxAge: 600,
      origins: ["https://partner.example", "http://localhost:3000"],
    });
    expect(declare({}).cors).toBeUndefined();
    expect(declare({ cors: { origins: ["*"] } }).cors).toEqual({
      credentials: false,
      exposeHeaders: [],
      maxAge: undefined,
      origins: ["*"],
    });
    const events = declare({
      cors: { origins: ["https://partner.example"] },
      output: sse({ tick: v.string() }),
    });
    expect(events.cors?.origins).toEqual(["https://partner.example"]);
  });

  it("rejects a malformed declaration with the place, cause, and fix", () => {
    expect(() => declare({ cors: true })).toThrow("cors as a non-object");
    expect(() => declare({ cors: { allowMethods: ["GET"], origins: ["*"] } })).toThrow(
      'unknown field "allowMethods"',
    );
    expect(() => declare({ cors: { origins: "https://partner.example" } })).toThrow(
      "cors.origins outside an array",
    );
    expect(() => declare({ cors: { origins: [42] } })).toThrow("cors.origins outside an array");
    expect(() => declare({ cors: { origins: [] } })).toThrow("empty array");
    expect(() =>
      declare({ cors: { origins: ["https://a.example", "https://a.example"] } }),
    ).toThrow("duplicate origin");
    expect(() => declare({ cors: { origins: ["*", "https://a.example"] } })).toThrow(
      '"*" beside named origins',
    );
    for (const origin of [
      "partner.example",
      "ftp://partner.example",
      "https://partner.example/path",
      "https://partner.example/",
      "https://EXAMPLE.example",
      "https://partner.example:443",
      "null",
    ]) {
      expect(() => declare({ cors: { origins: [origin] } })).toThrow(
        "serialized http or https origin",
      );
    }
    expect(() => declare({ cors: { credentials: true, origins: ["*"] } })).toThrow(
      "credentialed response must name the origins",
    );
    expect(() => declare({ cors: { credentials: "yes", origins: ["*"] } })).toThrow(
      "cors.credentials outside a boolean",
    );
  });

  it("rejects malformed exposeHeaders and maxAge", () => {
    expect(() => declare({ cors: { exposeHeaders: "x-total", origins: ["*"] } })).toThrow(
      "cors.exposeHeaders outside an array",
    );
    expect(() => declare({ cors: { exposeHeaders: ["bad header"], origins: ["*"] } })).toThrow(
      "invalid header name",
    );
    expect(() => declare({ cors: { exposeHeaders: ["content-type"], origins: ["*"] } })).toThrow(
      "already expose that header",
    );
    expect(() =>
      declare({ cors: { exposeHeaders: ["access-control-allow-origin"], origins: ["*"] } }),
    ).toThrow("cors declaration owns that header");
    expect(() => declare({ cors: { exposeHeaders: ["vary"], origins: ["*"] } })).toThrow(
      "cors declaration owns that header",
    );
    expect(() =>
      declare({
        cors: { exposeHeaders: ["x-request-id", "X-Request-Id"], origins: ["*"] },
      }),
    ).toThrow("duplicate header");
    expect(() => declare({ cors: { maxAge: "600", origins: ["*"] } })).toThrow(
      "cors.maxAge outside a number",
    );
    for (const maxAge of [-1, 1.5, 86_401]) {
      expect(() => declare({ cors: { maxAge, origins: ["*"] } })).toThrow(
        "whole seconds from 0 to 86400",
      );
    }
    expect(declare({ cors: { maxAge: 0, origins: ["*"] } }).cors?.maxAge).toBe(0);
  });
});

describe("cors placement", () => {
  it("rejects placements where cross-origin browser use cannot work", () => {
    expect(() =>
      declare({
        cors: { origins: ["*"] },
        output: socket({ receive: v.string(), send: v.string() }),
      }),
    ).toThrow("WebSocket upgrade is not a CORS request");
    expect(() => declare({ cors: { origins: ["*"] }, method: "OPTIONS" })).toThrow(
      "framework answers preflight",
    );
    expect(() =>
      declare({
        cors: { origins: ["*"] },
        input: { body: v.object({ event: v.string() }) },
        method: "POST",
        webhook: {
          contentType: "application/json",
          signatureHeader: "x-signature",
          verify: () => true,
        },
      }),
    ).toThrow("signed provider delivery is not a browser request");
    expect(() =>
      declare({
        auth: { requires: [requirement("session"), requirement("csrf")] },
        cors: { credentials: true, origins: ["https://partner.example"] },
        method: "POST",
      }),
    ).toThrow("CSRF verification requires a same-origin request");
    expect(() =>
      declare({
        auth: { requires: [requirement("session")] },
        cors: { origins: ["https://partner.example"] },
      }),
    ).toThrow("without credentials: true");
    expect(
      declare({
        auth: { requires: [requirement("session")] },
        cors: { credentials: true, origins: ["https://partner.example"] },
      }).cors?.credentials,
    ).toBe(true);
  });

  it("exposes only declared or framework-owned response headers", () => {
    expect(() => declare({ cors: { exposeHeaders: ["x-total-count"], origins: ["*"] } })).toThrow(
      "declare it in responseHeaders first",
    );
    const endpoint = declare({
      cors: { exposeHeaders: ["x-reason", "x-content-type-options"], origins: ["*"] },
      errors: {
        400: { description: "Bad", schema: v.object({ error: v.literal("bad") }) },
        404: v.object({ error: v.literal("missing") }),
        409: {
          description: "Conflict",
          headers: { "x-reason": "Why" },
          schema: v.object({ error: v.literal("conflict") }),
        },
      },
    });
    expect(endpoint.cors?.exposeHeaders).toEqual(["x-reason", "x-content-type-options"]);
    expect(() => declare({ responseHeaders: { vary: "Varies" } })).toThrow(
      "framework owns that header",
    );
    expect(() => declare({ responseHeaders: { "access-control-allow-origin": "Origin" } })).toThrow(
      "framework owns that header",
    );
  });
});

describe("cors expose framework headers", () => {
  it("allows exposing retry-after when rate limits are declared", () => {
    const endpoint = declare({
      cors: { exposeHeaders: ["retry-after"], origins: ["https://partner.example"] },
      rateLimits: [
        {
          key: "ip",
          limit: 5,
          onMissingIp: "reject",
          store: createMemoryRateLimitStore(),
          windowSeconds: 60,
        },
      ],
    });
    expect(endpoint.cors?.exposeHeaders).toEqual(["retry-after"]);
  });
});

describe("cors required response headers", () => {
  it("requires exposing required headers cross-origin code must read", () => {
    expect(() =>
      declare({
        cors: { origins: ["https://partner.example"] },
        responseHeaders: { etag: { description: "Tag.", required: true } },
      }),
    ).toThrow('required header "etag" in responseHeaders without exposing it');
    expect(() =>
      declare({
        cors: { origins: ["https://partner.example"] },
        errors: {
          412: {
            description: "Stale.",
            headers: { etag: { description: "Tag.", required: true } },
            schema: v.object({ error: v.literal("stale") }),
          },
        },
      }),
    ).toThrow('required header "etag" in error response headers for status 412');
    expect(() =>
      declare({
        cors: { origins: ["https://partner.example"] },
        rateLimits: [
          {
            key: "ip",
            limit: 5,
            onMissingIp: "reject",
            store: createMemoryRateLimitStore(),
            windowSeconds: 60,
          },
        ],
      }),
    ).toThrow('required header "retry-after" in the rateLimits 429 error response headers');
    const exposed = declare({
      cors: { exposeHeaders: ["etag"], origins: ["https://partner.example"] },
      responseHeaders: { etag: { description: "Tag.", required: true } },
    });
    expect(exposed.cors?.exposeHeaders).toEqual(["etag"]);
    const optional = declare({
      cors: { origins: ["https://partner.example"] },
      responseHeaders: { etag: "Tag." },
    });
    expect(optional.cors?.exposeHeaders).toEqual([]);
    const safelisted = declare({
      cors: { origins: ["https://partner.example"] },
      responseHeaders: { "last-modified": { description: "Changed.", required: true } },
    });
    expect(safelisted.cors?.exposeHeaders).toEqual([]);
  });
});
