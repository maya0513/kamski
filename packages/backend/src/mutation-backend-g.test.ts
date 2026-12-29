import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { csv, endpointDeclaration, raw, sse } from "./index.ts";
import { runWithIdempotency } from "./dispatch.test-helpers.ts";

import { assertIdempotencyDeclaration } from "./endpoints/idempotency-declaration.ts";
import { assertRateLimitDeclarations, prepareRateLimit } from "./endpoints/rate-limit.ts";

const tick = async (): Promise<void> =>
  new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 10);
  });

const tickSchema = v.object({ n: v.number() });
const declareRateLimit = (entry: Record<string, unknown>): unknown =>
  assertRateLimitDeclarations([entry], "endpoint GET /x");

describe("idempotency", () => {
  it("names the retain unit", () => {
    expect(() =>
      assertIdempotencyDeclaration(
        {
          maxStoredResponseBytes: 10,
          principal: () => "p",
          retainCompletedMs: 10,
          retainPendingMs: 0,
          store: () => undefined,
        },
        "endpoint POST /x",
      ),
    ).toThrow(
      "endpoint POST /x declares idempotency.retainPendingMs 0: the value is an integer number of milliseconds from 1 to 2592000000",
    );
  });

  it("replays, releases, and stores by storability", async () => {
    const calls: string[] = [];
    let peeked: unknown = null;
    const store = {
      claim: async () => {
        calls.push("claim");
        return { kind: "claimed" };
      },
      complete: async (_key: string, _id: string, record: { body: string }) => {
        calls.push(`complete:${record.body}`);
      },
      peek: async () => peeked,
      release: async () => {
        calls.push("release");
      },
      scope: "process",
    };
    const endpoint = {
      idempotency: {
        maxStoredResponseBytes: 100,
        principal: () => "principal",
        retainCompletedMs: 1000,
        retainPendingMs: 1000,
        store,
      },
      method: "POST",
      path: "/x",
      rateLimits: [{ key: "ip" }],
      status: 201,
    };
    const run = async (invoke: () => Promise<Response>): Promise<Response> =>
      runWithIdempotency({
        context: "endpoint POST /x",
        ctx: null,
        declaredHeaderNames: [],
        endpoint: endpoint as never,
        input: { headers: {}, params: {}, query: {} },
        invoke,
        notifyStoreError: () => undefined,
        request: new Request("http://x/x", {
          headers: { "idempotency-key": "key-1" },
          method: "POST",
        }),
        resolved: [],
      });
    const fingerprintOf = async (): Promise<string> => {
      let seen = "";
      const probe = {
        ...store,
        claim: async (_key: string, claim: { fingerprint: string }) => {
          seen = claim.fingerprint;
          return { kind: "claimed" };
        },
      };
      const original = endpoint.idempotency.store;
      endpoint.idempotency.store = probe as never;
      await run(async () => new Response("created", { status: 201 }));
      endpoint.idempotency.store = original;
      return seen;
    };
    const fingerprint = await fingerprintOf();
    calls.length = 0;
    peeked = {
      fingerprint,
      response: { body: "stored", headers: [], status: 201 },
    };
    let invoked = false;
    const replayed = await run(async () => {
      invoked = true;
      return new Response("fresh", { status: 201 });
    });
    expect(invoked).toBe(false);
    expect(replayed.headers.get("idempotency-replayed")).toBe("true");
    await expect(replayed.text()).resolves.toBe("stored");
    expect(calls).toEqual([]);
    peeked = null;
    calls.length = 0;
    const limited = Response.json({ error: "rate_limited" }, { status: 429 });
    limited.headers.set("x-kamski-declared-error", "1");
    await run(async () => limited);
    expect(calls).toEqual(["claim", 'complete:{"error":"rate_limited"}']);
    calls.length = 0;
    await run(async () => new Response("nope", { status: 500 }));
    expect(calls).toEqual(["claim", "release"]);
    calls.length = 0;
    const disturbed = new Response("created", { status: 201 });
    await disturbed.text();
    await run(async () => disturbed);
    expect(calls).toEqual(["claim", "complete:"]);
    calls.length = 0;
    const declared = Response.json({ error: "broken" }, { status: 500 });
    declared.headers.set("x-kamski-declared-error", "1");
    await run(async () => declared);
    expect(calls).toEqual(["claim", 'complete:{"error":"broken"}']);
  });
});

describe("introspection", () => {
  it("reads csv, sse, cors, raw errors, and rate limits back", () => {
    const endpoint = {
      access: { kind: "public" },
      cors: {
        credentials: false,
        exposeHeaders: ["x-a", "x-b"],
        maxAge: undefined,
        origins: ["https://partner.example"],
      },
      errors: {
        409: { headers: undefined, schema: raw(["text/plain", "text/html"]) },
      },
      input: {},
      method: "GET",
      output: csv(
        [
          { name: "actor_id", value: (row: { actor: string; count: number }) => row.actor },
          { name: "count", value: (row: { actor: string; count: number }) => row.count },
        ],
        { filename: "rows.csv" },
      ),
      path: "/rows",
      rateLimits: [
        {
          key: "ip",
          limit: 5,
          onMissingIp: "reject",
          store: { scope: "process" },
          windowSeconds: 60,
        },
      ],
      responseHeaders: {
        "x-a": { description: [undefined, /ab+c/giu] as never, required: true },
      },
      status: 200,
    };
    const data = endpointDeclaration(endpoint as never);
    expect(data.output).toEqual({
      columns: ["actor_id", "count"],
      filename: "rows.csv",
      kind: "csv",
    });
    expect(data.cors?.exposeHeaders).toEqual(["x-a", "x-b"]);
    expect(data.errors).toEqual([
      {
        description: { contentTypes: ["text/plain", "text/html"], kind: "raw" },
        headers: null,
        status: 409,
      },
    ]);
    expect(data.rateLimits).toEqual([
      {
        count: "requests",
        key: "ip",
        limit: 5,
        onMissingIp: "reject",
        resetOnSuccess: false,
        store: { kind: "store", scope: "process" },
        windowSeconds: 60,
      },
    ]);
    expect(data.responseHeaders).toEqual({
      "x-a": { description: [null, { flags: "giu", source: "ab+c" }], required: true },
    });
    const events = endpointDeclaration({
      ...endpoint,
      cors: undefined,
      errors: {},
      output: sse({ tick: tickSchema }),
      rateLimits: [],
      responseHeaders: {},
    } as never);
    expect(events.output.kind).toBe("sse");
    expect(Object.keys(events.output.events as Record<string, unknown>)).toEqual(["tick"]);
    const rawData = endpointDeclaration({
      ...endpoint,
      cors: undefined,
      errors: {},
      output: raw(["text/plain", "text/html"]),
      rateLimits: [],
      responseHeaders: {},
    } as never);
    expect(rawData.output).toEqual({
      contentTypes: ["text/plain", "text/html"],
      kind: "raw",
    });
  });
});

describe("rate limits", () => {
  const store = {
    consume: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
    peek: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
    record: async () => undefined,
    reset: async () => undefined,
    scope: "process",
  };

  it("names window and onMissingIp failures by kind", () => {
    expect(() =>
      declareRateLimit({ key: "ip", limit: 5, onMissingIp: "reject", store, windowSeconds: 0 }),
    ).toThrow(
      expect.objectContaining({
        message:
          "endpoint GET /x declares rateLimits[0].windowSeconds 0: the window is a positive number of seconds",
        name: "Error",
      }),
    );
    expect(() =>
      declareRateLimit({
        key: "ip",
        limit: 5,
        onMissingIp: "reject",
        store,
        windowSeconds: 0.0001,
      }),
    ).toThrow(
      "endpoint GET /x declares rateLimits[0].windowSeconds 0.0001: the window is a positive number of seconds",
    );
    expect(() =>
      declareRateLimit({ key: "ip", limit: 5, onMissingIp: 123, store, windowSeconds: 60 }),
    ).toThrow(
      expect.objectContaining({
        message: 'endpoint GET /x declares rateLimits[0].onMissingIp outside "reject" and "shared"',
        name: "TypeError",
      }),
    );
    expect(() =>
      declareRateLimit({ key: "ip", limit: 5, onMissingIp: "reject", store, windowSeconds: 60 }),
    ).not.toThrow();
    expect(() =>
      declareRateLimit({ key: "ip", limit: 5, onMissingIp: "shared", store, windowSeconds: 60 }),
    ).not.toThrow();
    expect(() =>
      declareRateLimit({ key: "ip", limit: 5, onMissingIp: "bogus", store, windowSeconds: 60 }),
    ).toThrow(
      expect.objectContaining({
        message: 'endpoint GET /x declares rateLimits[0].onMissingIp outside "reject" and "shared"',
        name: "Error",
      }),
    );
  });

  it("hands the session id to a custom key", async () => {
    const seen: unknown[] = [];
    const [rateLimit] = assertRateLimitDeclarations(
      [
        {
          key: (_input: unknown, _ctx: unknown, info: { sessionId: unknown }) => {
            seen.push(info.sessionId);
            return "custom";
          },
          limit: 5,
          store,
          windowSeconds: 60,
        },
      ],
      "endpoint GET /x",
    ) as unknown as [{ sessionIndex: number }];
    rateLimit.sessionIndex = 0;
    const prepared = await prepareRateLimit({
      context: "endpoint GET /x",
      ctx: null,
      input: { headers: {}, params: {}, query: {} } as never,
      rateLimit: rateLimit as never,
      request: new Request("http://x/x"),
      resolved: [{ id: "session-1" }],
    });
    expect(seen).toEqual(["session-1"]);
    expect(prepared.kind).toBe("ready");
    await tick();
  });
});
