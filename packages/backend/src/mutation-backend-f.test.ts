import { afterEach, describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { defineEndpoint, socket } from "./index.ts";

import {
  dispatchSocket,
  dispatchSocketUpgrade,
  socketResponseFor,
} from "./endpoints/socket-dispatch.ts";

import type { SocketTransport } from "./socket.ts";

import { entryOf } from "./dispatch.test-helpers.ts";

const schema = v.object({ ok: v.boolean() });
const receive = v.object({ n: v.number() });
const send = v.object({ n: v.number() });
const tick = async (): Promise<void> =>
  new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 10);
  });

interface FakeTransport extends SocketTransport {
  closes: [number, string][];
  emitClose(): void;
  emitMessage(text: string): void;
  sent: string[];
}

function fakeTransport(): FakeTransport {
  let messageListener: ((text: string) => void) | undefined;
  let closeListener: (() => void) | undefined;
  const transport: FakeTransport = {
    closes: [],
    sent: [],
    close(code = 1000, reason = ""): void {
      transport.closes.push([code, reason]);
    },
    emitClose(): void {
      closeListener?.();
    },
    emitMessage(text: string): void {
      messageListener?.(text);
    },
    onClose(listener): void {
      closeListener = listener;
    },
    onMessage(listener): void {
      messageListener = listener;
    },
    send(text: string): void {
      transport.sent.push(text);
    },
  };
  return transport;
}

function installPair(server: Record<string, unknown>): void {
  function Pair(this: Record<string, unknown>): void {
    this["0"] = { ...server };
    this["1"] = server;
  }
  Reflect.set(globalThis, "WebSocketPair", Pair);
}

function fakeServer(closes: [number, string][], accepts: string[]): Record<string, unknown> {
  return {
    accept: (): void => {
      accepts.push("accept");
    },
    addEventListener: (): void => undefined,
    close: (code: number, reason: string): void => {
      closes.push([code, reason]);
    },
    send: (): void => undefined,
  };
}

describe("socket dispatch", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "WebSocketPair");
  });

  it("answers upgrade_required without a socket pair", async () => {
    Reflect.deleteProperty(globalThis, "WebSocketPair");
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive, send }),
        path: "/sock",
      },
      () => undefined,
    );
    const response = await socketResponseFor(
      entryOf(endpoint),
      new Request("http://x/sock", { headers: { upgrade: "websocket" } }),
      { ctx: {} },
    );
    expect(response?.status).toBe(426);
    await expect(response?.json()).resolves.toEqual({ error: "upgrade_required" });
    const plain = defineEndpoint(
      { auth: "public", method: "GET", output: schema, path: "/plain" },
      async () => ({ ok: true }),
    );
    await expect(
      dispatchSocket([entryOf(plain)], new Request("http://x/plain"), {
        ctx: {},
        transport: fakeTransport(),
      }),
    ).resolves.toBeNull();
  });

  it("notifies hooks and stamps refusals", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive, send }),
        path: "/sock",
      },
      () => undefined,
    );
    const events: string[] = [];
    const result = await dispatchSocket(
      [{ ...entryOf(endpoint), auth: "required" }],
      new Request("http://x/sock"),
      {
        ctx: {},
        hooks: {
          onRequest: () => events.push("request"),
          onResponse: () => events.push("response"),
        },
        transport: fakeTransport(),
      },
    );
    expect(events).toEqual(["request", "response"]);
    const { response } = result as { response: Response };
    expect(response.status).toBe(403);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("keeps a refusal's own x-content-type-options header", async () => {
    const endpoint = defineEndpoint(
      {
        auth: {
          requires: [
            {
              name: "gate",
              resolve: async () => ({
                ok: false as const,
                response: new Response(null, {
                  headers: { "x-content-type-options": "custom" },
                  status: 401,
                }),
              }),
            } as never,
          ],
        },
        method: "GET",
        output: socket({ receive, send }),
        path: "/sock",
      },
      () => undefined,
    );
    const result = await dispatchSocket([entryOf(endpoint)], new Request("http://x/sock"), {
      ctx: {},
      transport: fakeTransport(),
    });
    const { response } = result as { response: Response };
    expect(response.status).toBe(401);
    expect(response.headers.get("x-content-type-options")).toBe("custom");
  });

  it("notifies a requirement failure once with its body", async () => {
    const endpoint = defineEndpoint(
      {
        auth: {
          requires: [
            {
              name: "gate",
              resolve: async () => {
                throw new Error("gate broke");
              },
            } as never,
          ],
        },
        method: "GET",
        output: socket({ receive, send }),
        path: "/sock",
      },
      () => undefined,
    );
    const errors: unknown[] = [];
    const result = await dispatchSocket([entryOf(endpoint)], new Request("http://x/sock"), {
      ctx: {},
      hooks: { onError: (error: unknown) => errors.push(error) },
      transport: fakeTransport(),
    });
    expect(errors.map((error) => (error as Error).message)).toEqual(["gate broke"]);
    const { response } = result as { response: Response };
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "internal_error" });
  });
});

describe("socket dispatch closing", () => {
  it("fails once after the handler closes", async () => {
    let captured: { close(): void; send(message: unknown): void } | undefined;
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive, send }),
        path: "/sock",
      },
      async (...args: unknown[]) => {
        captured = args[3] as never;
        await tick();
        throw new Error("task broke");
      },
    );
    const transport = fakeTransport();
    const errors: unknown[] = [];
    const result = await dispatchSocket([entryOf(endpoint)], new Request("http://x/sock"), {
      ctx: {},
      hooks: { onError: (error: unknown) => errors.push(error) },
      transport,
    });
    expect(result).toMatchObject({ accepted: true });
    captured?.close();
    await tick();
    await tick();
    expect(errors).toEqual([]);
    expect(transport.closes).toEqual([[1000, ""]]);
  });
});

describe("socket dispatch failures", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "WebSocketPair");
  });

  it("fails once for repeated handler failures", async () => {
    let captured: { send(message: unknown): void } | undefined;
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive, send }),
        path: "/sock",
      },
      async (...args: unknown[]) => {
        captured = args[3] as never;
        await tick();
        throw new Error("task broke");
      },
    );
    const transport = fakeTransport();
    const errors: unknown[] = [];
    await dispatchSocket([entryOf(endpoint)], new Request("http://x/sock"), {
      ctx: {},
      hooks: { onError: (error: unknown) => errors.push(error) },
      transport,
    });
    await tick();
    await tick();
    captured?.send({ n: "no" });
    await tick();
    expect(errors.map((error) => (error as Error).message)).toEqual(["task broke"]);
    expect(transport.closes).toEqual([[1011, "internal error"]]);
  });

  it("names a late handler value and answers upgrade_required", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive, send }),
        path: "/sock",
      },
      async () => ({ late: true }) as never,
    );
    const errors: unknown[] = [];
    await dispatchSocket([entryOf(endpoint)], new Request("http://x/sock"), {
      ctx: {},
      hooks: { onError: (error: unknown) => errors.push(error) },
      transport: fakeTransport(),
    });
    await tick();
    expect(errors.map((error) => (error as Error).message)).toEqual([
      "socket handler headers must arrive with the synchronous return value",
    ]);
    const refused = await socketResponseFor(entryOf(endpoint), new Request("http://x/sock"), {
      ctx: {},
    });
    expect(refused?.status).toBe(426);
    await expect(refused?.json()).resolves.toEqual({ error: "upgrade_required" });
  });

  it("accepts the pair and reads params from the path", async () => {
    const closes: [number, string][] = [];
    const accepts: string[] = [];
    installPair(fakeServer(closes, accepts));
    let seen: unknown;
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ room: v.string() }) },
        method: "GET",
        output: socket({ receive, send }),
        path: "/sock/[room]",
      },
      (input) => {
        seen = input.params;
        return undefined;
      },
    );
    const response = await socketResponseFor(
      entryOf(endpoint),
      new Request("http://x/sock/a", { headers: { upgrade: "websocket" } }),
      { ctx: {} },
    );
    expect(accepts).toEqual(["accept"]);
    expect(seen).toEqual({ room: "a" });
    expect(response?.status).toBe(426);
    await expect(response?.json()).resolves.toEqual({ error: "upgrade_required" });
  });

  it("picks the socket entry for the request method", async () => {
    const closes: [number, string][] = [];
    const accepts: string[] = [];
    installPair(fakeServer(closes, accepts));
    const seen: string[] = [];
    const postBase = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive, send }),
        path: "/sock",
      },
      () => {
        seen.push("post");
        return undefined;
      },
    );
    const post = { ...postBase, method: "POST" };
    const plain = defineEndpoint(
      { auth: "public", method: "GET", output: schema, path: "/sock" },
      async () => {
        seen.push("plain");
        return { ok: true };
      },
    );
    const get = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive, send }),
        path: "/sock",
      },
      () => {
        seen.push("get");
        return undefined;
      },
    );
    const response = await dispatchSocketUpgrade(
      [
        { ...entryOf(postBase), endpoint: post, method: "POST" } as never,
        entryOf(plain),
        entryOf(get),
      ],
      new Request("http://x/sock"),
      { ctx: {} },
    );
    expect(seen).toEqual(["get"]);
    expect(response?.status).toBe(426);
    expect(accepts).toEqual(["accept"]);
  });
});
