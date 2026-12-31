import { describe, expect, it } from "vite-plus/test";
import { createMemoryRateLimitStore } from "@kamski-js/stores";
import { makeSchema, v } from "@kamski-js/validation";
import {
  createDispatcher,
  createMemoryLogger,
  createMemoryTracer,
  defineEndpoint,
  defineObservability,
  defineRequirement,
  routeEntries,
  socket,
} from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { cookiePair, manager } from "./session.test-helpers.ts";
import { fakeTransport } from "./socket.test-helpers.ts";
import { parseBodyBytes } from "./endpoints/body.ts";
import { corsPreflightResponse } from "./endpoints/cors.ts";
import { validatedInput } from "./endpoints/dispatch-input.ts";
import { dispatchSocket } from "./endpoints/socket-dispatch.ts";

const okOutput = v.object({ ok: v.boolean() });

function endpointWith(
  extra: Record<string, unknown>,
  handler: unknown = async () => ({ ok: true }),
) {
  return defineEndpoint(
    { auth: "public", method: "GET", output: okOutput, path: "/x", ...extra } as never,
    handler as never,
  );
}

function FakeWebSocketPair(): Record<string, unknown> {
  const server = {
    accept: () => undefined,
    addEventListener: () => undefined,
    close: () => undefined,
    send: () => undefined,
  };
  return { 0: server, 1: server };
}

describe("dispatch boundaries", () => {
  it("answers the exact payload-too-large body for a decoded form body", async () => {
    const rawBytes = new Uint8Array(40).fill(233);
    const outcome = await parseBodyBytes(
      v.object({ text: v.string() }),
      rawBytes,
      new Request("http://localhost/x", {
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
      }),
      { arrayKeys: new Set(), formNavigation: true, maxBodyBytes: rawBytes.length },
    );
    expect(outcome.response?.status).toBe(413);
    await expect(outcome.response?.json()).resolves.toEqual({ error: "payload_too_large" });
  });

  it("answers 415 for a non-empty body with an unaccepted media type", async () => {
    const endpoint = endpointWith(
      { input: { body: v.object({ text: v.string() }) }, invalidates: [], method: "POST" },
      async () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(endpoint)], null);
    const response = await dispatch(
      new Request("http://localhost/x", {
        body: "hello",
        headers: { "content-type": "text/plain" },
        method: "POST",
      }),
    );
    expect(response.status).toBe(415);
    await expect(response.json()).resolves.toEqual({ error: "unsupported_media_type" });
    let queryRuns = 0;
    const countingQuery = makeSchema(
      (value) => {
        queryRuns += 1;
        return { ok: true as const, value: value as { q: string } };
      },
      { kind: "object", shape: { q: { kind: "string" } } },
    );
    const withQuery = endpointWith(
      {
        input: {
          body: v.object({ text: v.string() }),
          query: countingQuery,
        },
        invalidates: [],
        method: "POST",
      },
      async () => ({ ok: true }),
    );
    const queryResponse = await createDispatcher(
      [entryOf(withQuery)],
      null,
    )(
      new Request("http://localhost/x", {
        body: "hello",
        headers: { "content-type": "text/plain" },
        method: "POST",
      }),
    );
    expect(queryResponse.status).toBe(415);
    expect(queryRuns).toBe(0);
  });

  it("awaits an async handler and names the form failure page", async () => {
    const asyncEndpoint = endpointWith({ invalidates: [], method: "POST" }, async () => {
      await Promise.resolve();
      return { ok: true };
    });
    const dispatch = createDispatcher([entryOf(asyncEndpoint)], null);
    const response = await dispatch(new Request("http://localhost/x", { method: "POST" }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    const failing = endpointWith(
      {
        formResponse: { redirect: "/done" },
        invalidates: [],
        method: "POST",
        transport: ["fetch", "form"],
      },
      async () => {
        throw new Error("boom");
      },
    );
    const reader = endpointWith({});
    const failingDispatch = createDispatcher([entryOf(reader), entryOf(failing)], null);
    const failure = await failingDispatch(
      new Request("http://localhost/x", {
        headers: { "sec-fetch-mode": "navigate" },
        method: "POST",
      }),
    );
    expect(failure.status).toBe(500);
    await expect(failure.text()).resolves.toContain("The submission could not be completed.");
  });
});

describe("dispatch labels and refusals", () => {
  it("labels form and socket scopes with their transport", async () => {
    const logger = createMemoryLogger();
    const tracer = createMemoryTracer();
    const hooks = defineObservability({ logger, tracer });
    const formEndpoint = endpointWith({
      formResponse: { redirect: "/done" },
      invalidates: [],
      method: "POST",
      transport: ["fetch", "form"],
    });
    const dispatch = createDispatcher(routeEntries([formEndpoint]), {}, { hooks });
    const formResponse = await dispatch(
      new Request("http://localhost/x", {
        headers: { "sec-fetch-mode": "navigate" },
        method: "POST",
      }),
    );
    expect(formResponse.status).toBe(303);
    const completed = logger.records.find((record) => record.event === "http.request.completed");
    expect(completed?.transport).toBe("form");
  });

  it("omits the allow-headers header when no headers are derived", () => {
    const endpoint = endpointWith({
      cors: { origins: ["https://partner.example"] },
      formResponse: { redirect: "/done" },
      invalidates: [],
      method: "POST",
      transport: ["form"],
    });
    const response = corsPreflightResponse(
      routeEntries([endpoint]),
      new Request("http://localhost/x", {
        headers: {
          "access-control-request-method": "POST",
          origin: "https://partner.example",
        },
        method: "OPTIONS",
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.has("access-control-allow-headers")).toBe(false);
  });

  it("validates input without form navigation by default", async () => {
    const endpoint = endpointWith({
      input: { body: v.object({ text: v.string() }) },
      invalidates: [],
      method: "POST",
    });
    const outcome = await validatedInput(
      endpoint,
      {},
      new Request("http://localhost/x", {
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
      }),
      new TextEncoder().encode("text=hi"),
      1024,
    );
    expect("response" in outcome && outcome.response.status).toBe(415);
  });
});

describe("session position in requirements", () => {
  it("stamps no-store and keys rate limits when the session is not first", async () => {
    const sessions = manager();
    const sessionReq = sessions.sessionRequirement();
    const plain = defineRequirement("plain", () => ({ ok: true as const, value: true }));
    const seen: unknown[] = [];
    const endpoint = endpointWith(
      {
        auth: { requires: [plain, sessionReq] },
        rateLimits: [
          {
            key: (_input: unknown, _ctx: unknown, info: { sessionId?: string }) => {
              seen.push(info.sessionId);
              return "fixed";
            },
            limit: 5,
            store: createMemoryRateLimitStore(),
            windowSeconds: 60,
          },
        ],
      },
      async () => ({ ok: true }),
    );
    const created = await sessions.createSession({ userId: "7" });
    const dispatch = createDispatcher([entryOf(endpoint)], null);
    const response = await dispatch(
      new Request("http://localhost/x", {
        headers: { cookie: cookiePair(created.setCookie) },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(seen).toEqual([created.session.id]);
  });
});

describe("socket handler span", () => {
  it("ends the handler span for sync, async, and failing handlers", async () => {
    const logger = createMemoryLogger();
    const tracer = createMemoryTracer();
    const hooks = defineObservability({ logger, tracer });
    const messages = socket({ receive: v.object({}), send: v.object({}) });
    const slow = defineRequirement("slow", async () => {
      await Promise.resolve();
      return { ok: true as const, value: true };
    });
    const make = (path: string, handler: unknown, auth: unknown = "public") =>
      defineEndpoint({ auth, method: "GET", output: messages, path } as never, handler as never);
    const endpoints = [
      make("/ws-sync", () => undefined),
      make("/ws-async", async () => undefined),
      make("/ws-throw", () => {
        throw new TypeError("sync boom");
      }),
      make("/ws-reject", async () => {
        throw new TypeError("async boom");
      }),
      make("/ws-slow", () => undefined, { requires: [slow] }),
    ];
    const dispatch = createDispatcher(routeEntries(endpoints), {}, { hooks });
    const globals = globalThis as Record<string, unknown>;
    const previous = globals.WebSocketPair;
    globals.WebSocketPair = FakeWebSocketPair;
    try {
      await Promise.all(
        ["/ws-sync", "/ws-async", "/ws-throw", "/ws-reject", "/ws-slow"].map(async (path) => {
          await dispatch(
            new Request(`http://localhost${path}`, { headers: { upgrade: "websocket" } }),
          );
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      globals.WebSocketPair = previous;
    }
    const handlerSpans = tracer.spans.filter((span) => span.name === "http.handler");
    expect(handlerSpans).toHaveLength(5);
    expect(handlerSpans.every((span) => span.attributes.transport === "socket")).toBe(true);
    expect(handlerSpans.filter((span) => span.attributes.errorName === "TypeError")).toHaveLength(
      2,
    );
    const names = tracer.spans.map((span) => span.name);
    expect(names.lastIndexOf("http.handler")).toBeLessThan(names.lastIndexOf("http.request"));
  });

  it("ends the request span after the handler span for a slow requirement", async () => {
    const tracer = createMemoryTracer();
    const hooks = defineObservability({ tracer });
    const messages = socket({ receive: v.object({}), send: v.object({}) });
    const slow = defineRequirement("slow-order", async () => {
      await Promise.resolve();
      return { ok: true as const, value: true };
    });
    const endpoint = defineEndpoint(
      { auth: { requires: [slow] }, method: "GET", output: messages, path: "/ws-order" },
      () => undefined,
    );
    const dispatch = createDispatcher(routeEntries([endpoint]), {}, { hooks });
    const globals = globalThis as Record<string, unknown>;
    const previous = globals.WebSocketPair;
    globals.WebSocketPair = FakeWebSocketPair;
    try {
      await dispatch(
        new Request("http://localhost/ws-order", { headers: { upgrade: "websocket" } }),
      );
    } finally {
      globals.WebSocketPair = previous;
    }
    expect(tracer.spans.map((span) => span.name)).toEqual([
      "http.handler",
      "http.request",
      "http.request",
    ]);
  });

  it("passes the execution context to socket after-work", async () => {
    const waited: Promise<unknown>[] = [];
    const messages = socket({ receive: v.object({}), send: v.object({}) });
    const endpoint = defineEndpoint(
      { auth: "public", method: "GET", output: messages, path: "/ws" },
      (_input: unknown, ctx: { afterBestEffort(task: () => void): void }) => {
        ctx.afterBestEffort(() => undefined);
      },
    );
    const fake = fakeTransport();
    const result = await dispatchSocket(
      routeEntries([endpoint]),
      new Request("http://localhost/ws"),
      {
        ctx: {},
        execution: {
          waitUntil: (promise: Promise<unknown>) => {
            waited.push(promise);
          },
        },
        transport: fake.transport,
      },
    );
    expect(result).toEqual({ accepted: true, headers: {}, setCookies: [] });
    expect(waited).toHaveLength(1);
  });
});
