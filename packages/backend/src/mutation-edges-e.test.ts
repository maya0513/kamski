import { afterEach, describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { defineEndpoint, socket, withResponse } from "./index.ts";
import {
  dispatchSocket,
  dispatchSocketUpgrade,
  socketResponseFor,
} from "./endpoints/socket-dispatch.ts";
import { wireSocket, workersSocketPair, type SocketTransport } from "./socket.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

interface FakeTransport extends SocketTransport {
  sent: string[];
  closes: [number, string][];
  emitMessage(text: string): void;
  emitClose(): void;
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

const receive = v.object({ n: v.number() });
const send = v.object({ n: v.number() });

describe("wireSocket", () => {
  it("closes once and stops sending after close", () => {
    const transport = fakeTransport();
    wireSocket({
      handler: (sock) => {
        sock.send({ n: 1 });
        sock.close(1000, "bye");
        sock.close(1001, "again");
        sock.send({ n: 2 });
      },
      onError: () => undefined,
      receive,
      send,
      transport,
    });
    expect(transport.sent).toEqual(['{"n":1}']);
    expect(transport.closes).toEqual([[1000, "bye"]]);
  });

  it("notifies close listeners once when the transport closes", () => {
    const transport = fakeTransport();
    let closes = 0;
    wireSocket({
      handler: (sock) => {
        sock.onClose(() => {
          closes += 1;
        });
      },
      onError: () => undefined,
      receive,
      send,
      transport,
    });
    transport.emitClose();
    transport.emitClose();
    expect(closes).toBe(1);
  });

  it("fails with the exact message on an invalid send", () => {
    const transport = fakeTransport();
    const errors: unknown[] = [];
    wireSocket({
      handler: (sock) => {
        sock.send({ n: "no" });
      },
      onError: (error) => errors.push(error),
      receive,
      send,
      transport,
    });
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe("socket send message failed its declared schema");
    expect(transport.closes).toEqual([[1011, "internal error"]]);
  });

  it("fails when a message listener throws", () => {
    const transport = fakeTransport();
    const errors: unknown[] = [];
    wireSocket({
      handler: (sock) => {
        sock.onMessage(() => {
          throw new Error("listener broke");
        });
      },
      onError: (error) => errors.push(error),
      receive,
      send,
      transport,
    });
    transport.emitMessage('{"n":1}');
    expect(errors.map((error) => (error as Error).message)).toEqual(["listener broke"]);
    expect(transport.closes).toEqual([[1011, "internal error"]]);
  });

  it("fails when the handler task resolves with response headers", async () => {
    const transport = fakeTransport();
    const errors: unknown[] = [];
    wireSocket({
      handler: async () => withResponse(undefined, { headers: {} }),
      onError: (error) => errors.push(error),
      receive,
      send,
      transport,
    });
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 10);
    });
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toContain(
      "socket handler response headers arrive with the synchronous return value",
    );
  });
});

function installPair(client: unknown, server: unknown): void {
  function Pair(this: Record<string, unknown>): void {
    this["0"] = client;
    this["1"] = server;
  }
  Reflect.set(globalThis, "WebSocketPair", Pair);
}

function fakeSocket(): Record<string, unknown> {
  const listeners = new Map<string, (event: { data?: unknown }) => void>();
  return {
    accept: (): void => undefined,
    addEventListener: (type: string, listener: (event: { data?: unknown }) => void): void => {
      listeners.set(type, listener);
    },
    close: (): void => undefined,
    fire: (type: string): void => listeners.get(type)?.({}),
    listeners,
    send: (): void => undefined,
  };
}

describe("workersSocketPair", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "WebSocketPair");
  });
  it("rejects pairs missing any socket method", () => {
    for (const missing of ["accept", "send", "close", "addEventListener"]) {
      const server = fakeSocket();
      Reflect.deleteProperty(server, missing);
      installPair(fakeSocket(), server);
      expect(workersSocketPair()).toBeNull();
      const client = fakeSocket();
      Reflect.deleteProperty(client, missing);
      installPair(client, fakeSocket());
      expect(workersSocketPair()).toBeNull();
    }
  });

  it("wires transport close listeners to the close event", () => {
    const server = fakeSocket();
    installPair(fakeSocket(), server);
    const pair = workersSocketPair();
    let closes = 0;
    pair?.transport.onClose(() => {
      closes += 1;
    });
    expect([...(server.listeners as Map<string, unknown>).keys()]).toEqual(["close"]);
    (server.fire as (type: string) => void)("close");
    expect(closes).toBe(1);
  });
});

const socketEndpoint = defineEndpoint(
  {
    auth: "public",
    input: { query: v.object({ room: v.string() }) },
    method: "GET",
    output: socket({ receive, send }),
    path: "/sock",
  },
  () => undefined,
);

describe("dispatchSocket", () => {
  it("answers null for a method mismatch", async () => {
    const result = await dispatchSocket(
      [entryOf(socketEndpoint)],
      new Request("http://x/sock?room=a", { method: "POST" }),
      { ctx: {}, transport: fakeTransport() },
    );
    expect(result).toBeNull();
  });

  it("answers forbidden with its error body on an auth mismatch", async () => {
    const entry = { ...entryOf(socketEndpoint), auth: "required" };
    const result = await dispatchSocket([entry], new Request("http://x/sock?room=a"), {
      ctx: {},
      transport: fakeTransport(),
    });
    const { response } = result as { response: Response };
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "forbidden" });
  });

  it("answers forbidden on a cross-origin upgrade", async () => {
    const result = await dispatchSocket(
      [entryOf(socketEndpoint)],
      new Request("http://x/sock?room=a", { headers: { origin: "http://evil.example" } }),
      { ctx: {}, transport: fakeTransport() },
    );
    const { response } = result as { response: Response };
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "forbidden" });
  });

  it("answers validation_failed with issues for a bad query", async () => {
    const result = await dispatchSocket([entryOf(socketEndpoint)], new Request("http://x/sock"), {
      ctx: {},
      transport: fakeTransport(),
    });
    const { response } = result as { response: Response };
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; issues: unknown[] };
    expect(body.error).toBe("validation_failed");
    expect(body.issues.length).toBeGreaterThan(0);
  });

  it("hands each requirement a fresh deps array", async () => {
    const seen: unknown[] = [];
    const make = (name: string): Record<string, unknown> => ({
      dependsOn: [],
      name,
      resolve: (_request: Request, _ctx: unknown, deps: unknown) => {
        seen.push(deps);
        return { ok: true, value: true };
      },
    });
    const base = entryOf(socketEndpoint);
    const entry = {
      ...base,
      auth: "required",
      endpoint: {
        ...base.endpoint,
        access: { kind: "required", requires: [make("a"), make("b")] },
        input: {},
      },
    };
    const result = await dispatchSocket([entry as never], new Request("http://x/sock"), {
      ctx: {},
      transport: fakeTransport(),
    });
    expect(result).toMatchObject({ accepted: true });
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe(seen[1]);
  });
});

describe("socket upgrade responses", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "WebSocketPair");
  });

  it("answers upgrade_required without a socket pair", async () => {
    const response = await dispatchSocketUpgrade([], new Request("http://x/sock"), { ctx: {} });
    expect(response?.status).toBe(426);
    await expect(response?.json()).resolves.toEqual({ error: "upgrade_required" });
  });

  it("answers upgrade_required without the upgrade header and accepts its casing", async () => {
    const entry = entryOf(socketEndpoint);
    const plain = await socketResponseFor(entry, new Request("http://x/sock?room=a"), { ctx: {} });
    expect(plain?.status).toBe(426);
    await expect(plain?.json()).resolves.toEqual({ error: "upgrade_required" });
    const wrong = await socketResponseFor(
      entry,
      new Request("http://x/sock?room=a", { headers: { upgrade: "h2c" } }),
      { ctx: {} },
    );
    expect(wrong?.status).toBe(426);
  });

  it("closes the pair with not found and rejected reasons", async () => {
    const closes: [number, string][] = [];
    const server = {
      accept: (): void => undefined,
      addEventListener: (): void => undefined,
      close: (code: number, reason: string): void => {
        closes.push([code, reason]);
      },
      send: (): void => undefined,
    };
    installPair({ ...server }, server);
    const missing = await dispatchSocketUpgrade([], new Request("http://x/nope"), { ctx: {} });
    expect(missing).toBeNull();
    expect(closes).toEqual([[1008, "not found"]]);
    const rejected = await dispatchSocketUpgrade(
      [entryOf(socketEndpoint)],
      new Request("http://x/sock"),
      { ctx: {} },
    );
    expect(rejected?.status).toBe(400);
    expect(closes).toEqual([
      [1008, "not found"],
      [1008, "rejected"],
    ]);
    const upgraded = await socketResponseFor(
      entryOf(socketEndpoint),
      new Request("http://x/sock?room=a", { headers: { upgrade: "WebSocket" } }),
      { ctx: {} },
    );
    expect(upgraded?.status).toBe(426);
    expect(closes.at(-1)).toEqual([1011, "upgrade unsupported"]);
  });
});

describe("socket dispatch hooks", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "WebSocketPair");
  });

  it("notifies the error hook when a socket handler throws", async () => {
    const server = {
      accept: (): void => undefined,
      addEventListener: (): void => undefined,
      close: (): void => undefined,
      send: (): void => undefined,
    };
    installPair({ ...server }, server);
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive, send }),
        path: "/boom",
      },
      () => {
        throw new Error("handler broke");
      },
    );
    const { createDispatcher } = await import("./index.ts");
    const errors: unknown[] = [];
    const dispatch = createDispatcher([entryOf(endpoint)], null, {
      hooks: { onError: (error: unknown) => errors.push(error) },
    });
    const response = await dispatch(
      new Request("http://x/boom", { headers: { upgrade: "websocket" } }),
    );
    expect(response.status).toBe(500);
    expect(errors.map((error) => (error as Error).message)).toEqual(["handler broke"]);
  });
});

describe("socketResponseFor upgrade requirement", () => {
  it("answers 426 upgrade_required without an upgrade header", async () => {
    const response = await socketResponseFor(
      entryOf(socketEndpoint),
      new Request("http://x/sock?room=a"),
      { ctx: {} },
    );
    expect(response?.status).toBe(426);
    await expect(response?.json()).resolves.toEqual({ error: "upgrade_required" });
  });
});
