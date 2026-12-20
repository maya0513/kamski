import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { queueResponseSetCookie } from "@kamski-js/core/internal";
import { createMemoryRateLimitStore } from "@kamski-js/stores";
import {
  defineEndpoint,
  defineRequirement,
  dispatchSocket,
  routeEntries,
  socket,
  sse,
  withResponse,
  type Endpoint,
} from "./index.ts";
import { caller, entryOf } from "./dispatch.test-helpers.ts";
import { fakeTransport } from "./socket.test-helpers.ts";

const tick = v.object({ n: v.number() });

async function* ticks(): AsyncGenerator<{ data: { n: number }; event: "tick" }> {
  yield { data: { n: 1 }, event: "tick" };
}

function sseEndpoint(handler: () => unknown, extra: Record<string, unknown> = {}): Endpoint {
  return defineEndpoint(
    {
      auth: "public",
      method: "GET",
      output: sse({ tick }),
      path: "/events",
      ...extra,
    } as never,
    handler as never,
  );
}

const messages = socket({ receive: v.string(), send: v.string() });

function socketEndpoint(handler: () => unknown, extra: Record<string, unknown> = {}): Endpoint {
  return defineEndpoint(
    { auth: "public", method: "GET", output: messages, path: "/socket", ...extra } as never,
    handler as never,
  );
}

async function socketResult(endpoint: Endpoint) {
  const fake = fakeTransport();
  const result = await dispatchSocket(
    routeEntries([endpoint]),
    new Request("http://localhost/socket"),
    {
      ctx: {},
      transport: fake.transport,
    },
  );
  return { fake, result };
}

describe("sse response headers", () => {
  it("carries declared headers and set-cookie beside the framework headers", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: sse({ tick }),
        path: "/events",
        responseHeaders: {
          "cache-control": "Caching policy for the stream.",
          "x-trace": { description: "Trace id.", required: true },
        },
      },
      async () =>
        withResponse(ticks(), {
          headers: { "cache-control": "private", "x-trace": "t1" },
          setCookie: "seen=1; Path=/",
        }),
    );
    const response = await caller([entryOf(endpoint)], null)("/events");
    expect(response.status).toBe(200);
    expect(response.headers.get("x-trace")).toBe("t1");
    expect(response.headers.get("cache-control")).toBe("private");
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.getSetCookie()).toEqual(["seen=1; Path=/"]);
    await expect(response.text()).resolves.toContain('"n":1');
    const plain = await caller(
      [entryOf(sseEndpoint(() => ticks(), { responseHeaders: { "x-trace": "Trace id." } }))],
      null,
    )("/events");
    expect(plain.status).toBe(200);
    expect(plain.headers.get("cache-control")).toBe("no-cache");
    await plain.text();
  });
});

describe("sse response header refusal", () => {
  it("rejects missing, undeclared, and unsafe supplied headers with 500", async () => {
    const required = { responseHeaders: { "x-trace": { required: true } } };
    const cases: Endpoint[] = [
      sseEndpoint(() => ticks(), required),
      sseEndpoint(() => withResponse(ticks(), { headers: {} }), required),
      sseEndpoint(() => withResponse(ticks(), { headers: { "x-other": "1" } }), {
        responseHeaders: { "x-trace": "Trace id." },
      }),
      sseEndpoint(() => withResponse(ticks(), { headers: { "x-trace": "a\r\nb" } }), {
        responseHeaders: { "x-trace": "Trace id." },
      }),
      sseEndpoint(() => withResponse(ticks(), { setCookie: "a=b\r\nc" })),
      sseEndpoint(() => withResponse({ n: 1 }, { headers: { "x-trace": "t" } }), {
        responseHeaders: { "x-trace": "Trace id." },
      }),
      sseEndpoint(() => ({ n: 1 })),
    ];
    await Promise.all(
      cases.map(async (endpoint) => {
        const response = await caller([entryOf(endpoint)], null)("/events");
        expect(response.status).toBe(500);
        await expect(response.json()).resolves.toEqual({ error: "response_validation_failed" });
      }),
    );
  });
});

describe("socket response headers", () => {
  it("accepts with declared headers, set-cookie, and queued cookies", async () => {
    const renew = defineRequirement("renew", async (request: Request) => {
      queueResponseSetCookie(request, "renewed=1; Path=/");
      return { ok: true as const, value: true };
    });
    const endpoint = defineEndpoint(
      {
        auth: { requires: [renew] },
        method: "GET",
        output: messages,
        path: "/socket",
        responseHeaders: { "x-trace": { description: "Trace id.", required: true } },
      },
      (_input, _ctx, _resolved, socket) => {
        socket.send("connected");
        return withResponse(undefined, {
          headers: { "x-trace": "t1" },
          setCookie: ["seen=1; Path=/"],
        });
      },
    );
    const { fake, result } = await socketResult(endpoint);
    expect(result).toEqual({
      accepted: true,
      headers: { "x-trace": "t1" },
      setCookies: ["seen=1; Path=/", "renewed=1; Path=/"],
    });
    expect(fake.sent).toEqual([JSON.stringify("connected")]);
  });

  it("keeps a long handler task running past the upgrade answer", async () => {
    let release: (() => void) | undefined;
    const task = new Promise<void>((resolvePromise) => {
      release = resolvePromise;
    });
    const wrapped = socketEndpoint(() => withResponse(task, { headers: { "x-trace": "t1" } }), {
      responseHeaders: { "x-trace": { required: true } },
    });
    const first = await socketResult(wrapped);
    expect(first.result).toMatchObject({ accepted: true, headers: { "x-trace": "t1" } });
    release?.();
    await task;
    let failTask: ((error: Error) => void) | undefined;
    const failingTask = new Promise<void>((_resolve, rejectPromise) => {
      failTask = rejectPromise;
    });
    const errors: unknown[] = [];
    const failing = socketEndpoint(() => withResponse(failingTask, { setCookie: "a=b" }));
    const fake = fakeTransport();
    const result = await dispatchSocket(
      routeEntries([failing]),
      new Request("http://localhost/socket"),
      {
        ctx: {},
        hooks: {
          onError: (error: unknown) => {
            errors.push(error);
          },
        },
        transport: fake.transport,
      },
    );
    expect(result).toMatchObject({ accepted: true, setCookies: ["a=b"] });
    failTask?.(new Error("task boom"));
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 0);
    });
    expect(fake.closed.at(-1)).toEqual([1011, "internal error"]);
    expect(errors).toHaveLength(1);
    const plain = socketEndpoint(async () => {
      await new Promise((resolvePromise) => {
        setTimeout(resolvePromise, 20);
      });
    });
    const plainResult = await socketResult(plain);
    expect(plainResult.result).toEqual({ accepted: true, headers: {}, setCookies: [] });
  });

  it("refuses the upgrade when supplied headers break the declaration", async () => {
    const required = { responseHeaders: { "x-trace": { required: true } } };
    const cases: Endpoint[] = [
      socketEndpoint(() => {}, required),
      socketEndpoint(async () => {}, required),
      socketEndpoint(() => withResponse(undefined, { headers: { "x-other": "1" } }), {
        responseHeaders: { "x-trace": "Trace id." },
      }),
      socketEndpoint(() => withResponse(undefined, { headers: { "x-trace": "a\r\nb" } }), {
        responseHeaders: { "x-trace": "Trace id." },
      }),
      socketEndpoint(() => withResponse(undefined, { setCookie: "a=b\r\nc" })),
      socketEndpoint(() => 42),
      socketEndpoint(() => withResponse(42, { headers: { "x-trace": "t" } }), {
        responseHeaders: { "x-trace": "Trace id." },
      }),
    ];
    await Promise.all(
      cases.map(async (endpoint) => {
        const { result } = await socketResult(endpoint);
        expect(result).toMatchObject({ response: { status: 500 } });
        if (result !== null && "response" in result) {
          await expect(result.response.json()).resolves.toEqual({
            error: "response_validation_failed",
          });
        }
      }),
    );
  });
});

describe("socket response header failures", () => {
  it("answers a synchronous handler failure as a refused upgrade", async () => {
    const errors: unknown[] = [];
    const endpoint = socketEndpoint(() => {
      throw new Error("handler boom");
    });
    const fake = fakeTransport();
    const result = await dispatchSocket(
      routeEntries([endpoint]),
      new Request("http://localhost/socket"),
      {
        ctx: {},
        hooks: {
          onError: (error: unknown) => {
            errors.push(error);
          },
        },
        transport: fake.transport,
      },
    );
    expect(result).toMatchObject({ response: { status: 500 } });
    if (result !== null && "response" in result) {
      await expect(result.response.json()).resolves.toEqual({ error: "internal_error" });
    }
    expect(fake.closed.at(-1)).toEqual([1011, "internal error"]);
    expect(errors).toHaveLength(1);
  });

  it("closes when headers arrive after the synchronous return", async () => {
    const errors: unknown[] = [];
    const endpoint = socketEndpoint(
      async () => withResponse(undefined, { headers: { "x-trace": "late" } }),
      { responseHeaders: { "x-trace": "Trace id." } },
    );
    const fake = fakeTransport();
    const result = await dispatchSocket(
      routeEntries([endpoint]),
      new Request("http://localhost/socket"),
      {
        ctx: {},
        hooks: {
          onError: (error: unknown) => {
            errors.push(error);
          },
        },
        transport: fake.transport,
      },
    );
    expect(result).toEqual({ accepted: true, headers: {}, setCookies: [] });
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 0);
    });
    expect(fake.closed.at(-1)).toEqual([1011, "internal error"]);
    expect(errors[0]).toBeInstanceOf(TypeError);
  });

  it("rejects upgrade-owned header declarations and keeps the other bans", () => {
    for (const name of [
      "upgrade",
      "Connection",
      "sec-websocket-accept",
      "sec-websocket-protocol",
    ]) {
      expect(() => socketEndpoint(() => {}, { responseHeaders: { [name]: "Owned." } })).toThrow(
        "the framework owns that header on the upgrade response",
      );
    }
    expect(() => socketEndpoint(() => {}, { errors: {} })).toThrow("beside a socket output");
    expect(() =>
      socketEndpoint(() => {}, {
        rateLimits: [
          {
            key: "ip",
            onMissingIp: "reject" as const,
            limit: 5,
            store: createMemoryRateLimitStore(),
            windowSeconds: 60,
          },
        ],
      }),
    ).toThrow("beside a socket output");
    expect(() =>
      sseEndpoint(() => ticks(), { responseHeaders: { "content-type": "Type." } }),
    ).toThrow("the framework owns that header");
    expect(() =>
      socketEndpoint(() => {}, { responseHeaders: { "content-type": "Type." } }),
    ).toThrow("the framework owns that header");
  });

  it("carries the declared header names in the handler return types", () => {
    const feed = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        // @ts-expect-error the header name is outside the declaration
        output: sse({ tick }),
        path: "/events",
        responseHeaders: { "x-trace": "Trace id." },
      },
      () => withResponse(ticks(), { headers: { "x-other": "t" } }),
    );
    expect(feed.responseHeaders).toEqual({
      "x-trace": { description: "Trace id.", required: false },
    });
    const echo = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: messages,
        path: "/socket",
        responseHeaders: { "x-trace": "Trace id." },
      },
      (_input, _ctx, _resolved, socket) => {
        socket.onMessage(() => {});
        return withResponse(undefined, { headers: { "x-trace": "t" } });
      },
    );
    expect(echo.path).toBe("/socket");
    const undeclared = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        // @ts-expect-error the header name is outside the declaration
        output: messages,
        path: "/socket",
        responseHeaders: { "x-trace": "Trace id." },
      },
      () => withResponse(undefined, { headers: { "x-other": "t" } }),
    );
    expect(undeclared.path).toBe("/socket");
    const late = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        // @ts-expect-error socket headers arrive with the synchronous return value
        output: messages,
        path: "/socket",
        responseHeaders: { "x-trace": "Trace id." },
      },
      async () => withResponse(undefined, { headers: { "x-trace": "t" } }),
    );
    expect(late.path).toBe("/socket");
  });
});
