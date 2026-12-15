import { generateOpenApi } from "../src/build/openapi.ts";
import { dispatchSocketUpgrade } from "../src/endpoints/socket-dispatch.ts";
import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  defineEndpoint,
  defineRequirement,
  dispatchSocket,
  routeEntries,
  socket,
  type SocketTransport,
} from "../src/index.ts";

function fakeTransport(): {
  transport: SocketTransport;
  sent: string[];
  closed: [number | undefined, string | undefined][];
  receive(text: string): void;
  drop(): void;
} {
  const sent: string[] = [];
  const closed: [number | undefined, string | undefined][] = [];
  let messageListener: ((text: string) => void) | undefined;
  let closeListener: (() => void) | undefined;
  return {
    closed,
    drop(): void {
      closeListener?.();
    },
    receive(text): void {
      messageListener?.(text);
    },
    sent,
    transport: {
      close(code, reason): void {
        closed.push([code, reason]);
      },
      onClose(listener): void {
        closeListener = listener;
      },
      onMessage(listener): void {
        messageListener = listener;
      },
      send(text): void {
        sent.push(text);
      },
    },
  };
}

const textSchema = v.object({ text: v.string() });
const roomTextSchema = v.object({ room: v.string(), text: v.string() });
const echo = defineEndpoint(
  {
    auth: "public",
    input: { query: v.object({ room: v.string() }) },
    method: "GET",
    output: socket({
      receive: textSchema,
      send: roomTextSchema,
    }),
    path: "/api/echo",
  },
  (input, _ctx, _resolved, socket) => {
    socket.onMessage((message) => {
      socket.send({ room: input.query.room, text: message.text });
    });
  },
);

const echoEntries = routeEntries([echo]);

describe("socket coverage edges", () => {
  it("rejects body, status, and missing message schemas beside a socket", () => {
    const base = { auth: "public", method: "GET", path: "/api/bad" } as const;
    expect(() =>
      defineEndpoint(
        {
          ...base,
          input: { body: v.string() },
          output: socket({ receive: v.string(), send: v.string() }),
        } as never,
        () => {},
      ),
    ).toThrow("declares a body input beside a socket output");
    expect(() =>
      defineEndpoint(
        {
          ...base,
          output: socket({ receive: v.string(), send: v.string() }),
          status: 200,
        } as never,
        () => {},
      ),
    ).toThrow("beside a socket output");
    expect(() =>
      defineEndpoint(
        { ...base, output: socket({ receive: {} as never, send: v.string() }) } as never,
        () => {},
      ),
    ).toThrow("without message schemas");
  });

  it("documents the socket upgrade in OpenAPI", () => {
    const document = generateOpenApi(echoEntries, { title: "t", version: "1" });
    expect(JSON.stringify(document)).toContain("WebSocket upgrade");
  });

  it("returns null without a match and closes on handler and listener errors", async () => {
    const fake = fakeTransport();
    await expect(
      dispatchSocket(echoEntries, new Request("http://localhost/api/nope"), {
        ctx: {},
        transport: fake.transport,
      }),
    ).resolves.toBeNull();
    const failing = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive: v.string(), send: v.string() }),
        path: "/api/failing",
      },
      (_input, _ctx, _resolved, socket) => {
        socket.onMessage(() => {
          throw new Error("listener boom");
        });
        socket.onClose(() => {});
        socket.send(42 as never);
      },
    );
    const errors: unknown[] = [];
    const result = await dispatchSocket(
      routeEntries([failing]),
      new Request("http://localhost/api/failing"),
      {
        ctx: {},
        hooks: {
          onError: (event: { error: unknown }) => {
            errors.push(event.error);
          },
        },
        transport: fake.transport,
      },
    );
    expect(result).toEqual({ accepted: true });
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 0);
    });
    expect(fake.closed.at(-1)).toEqual([1011, "internal error"]);
    expect(errors).toHaveLength(1);
    fake.receive(JSON.stringify("hi"));
    fake.drop();
    expect(fake.closed.at(-1)).toEqual([1011, "internal error"]);
  });

  it("resolves requirements with dependencies before accepting", async () => {
    const user = defineRequirement("user", async () => ({ ok: true, value: "mei" }));
    const room = defineRequirement("room", [user], async (_request, _ctx, [name]) => ({
      ok: true,
      value: `room:${name}`,
    }));
    const guarded = defineEndpoint(
      {
        auth: { requires: [user, room] },
        method: "GET",
        output: socket({ receive: v.string(), send: v.string() }),
        path: "/api/guarded",
      },
      (_input, _ctx, resolved, socket) => {
        socket.send(resolved[1]);
      },
    );
    const fake = fakeTransport();
    const result = await dispatchSocket(
      routeEntries([guarded]),
      new Request("http://localhost/api/guarded"),
      { ctx: {}, transport: fake.transport },
    );
    expect(result).toEqual({ accepted: true });
    expect(fake.sent).toEqual([JSON.stringify("room:mei")]);
    const denied = defineRequirement("denied", async () => ({
      ok: false,
      response: new Response("no", { status: 401 }),
    }));
    const deniedEndpoint = defineEndpoint(
      {
        auth: { requires: [denied] },
        method: "GET",
        output: socket({ receive: v.string(), send: v.string() }),
        path: "/api/denied",
      },
      () => {},
    );
    const deniedResult = await dispatchSocket(
      routeEntries([deniedEndpoint]),
      new Request("http://localhost/api/denied"),
      { ctx: {}, transport: fake.transport },
    );
    expect(deniedResult).toMatchObject({ response: { status: 401 } });
  });
});

describe("workers socket pair", () => {
  it("bridges a Workers socket pair when the runtime provides one", async () => {
    const listeners = new Map<string, ((event: { data?: unknown }) => void)[]>();
    const sent: string[] = [];
    const closed: [number | undefined, string | undefined][] = [];
    let accepted = false;
    const serverSocket = {
      accept(): void {
        accepted = true;
      },
      addEventListener(type: string, listener: (event: { data?: unknown }) => void): void {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
      close(code?: number, reason?: string): void {
        closed.push([code, reason]);
      },
      send(text: string): void {
        sent.push(text);
      },
    };
    const globals = globalThis as Record<string, unknown>;
    const previous = globals.WebSocketPair;
    globals.WebSocketPair = function WebSocketPair() {
      return { 0: serverSocket, 1: serverSocket };
    };
    try {
      const response = await dispatchSocketUpgrade(
        echoEntries,
        new Request("http://localhost/api/echo?room=lobby", {
          headers: { upgrade: "websocket" },
        }),
        { ctx: {} },
      );
      expect([101, 426]).toContain(response?.status);
      expect(accepted).toBe(true);
      for (const listener of listeners.get("message") ?? []) {
        listener({ data: JSON.stringify({ text: "hi" }) });
        listener({ data: 42 });
      }
      expect(sent).toEqual([JSON.stringify({ room: "lobby", text: "hi" })]);
      for (const listener of listeners.get("close") ?? []) {
        listener({});
      }
      const missing = await dispatchSocketUpgrade(
        echoEntries,
        new Request("http://localhost/api/nope", { headers: { upgrade: "websocket" } }),
        { ctx: {} },
      );
      expect(missing).toBeNull();
      const rejected = await dispatchSocketUpgrade(
        echoEntries,
        new Request("http://localhost/api/echo", { headers: { upgrade: "websocket" } }),
        { ctx: {} },
      );
      expect(rejected?.status).toBe(400);
      expect(closed.length).toBeGreaterThan(0);
    } finally {
      globals.WebSocketPair = previous;
    }
  });

  it("ignores a malformed Workers socket pair", async () => {
    const globals = globalThis as Record<string, unknown>;
    const previous = globals.WebSocketPair;
    try {
      const malformed = { 0: {}, 1: null };
      globals.WebSocketPair = function WebSocketPair() {
        return malformed;
      };
      const response = await dispatchSocketUpgrade(
        echoEntries,
        new Request("http://localhost/api/echo?room=lobby", {
          headers: { upgrade: "websocket" },
        }),
        { ctx: {} },
      );
      expect(response?.status).toBe(426);
      globals.WebSocketPair = () => null;
      const primitive = await dispatchSocketUpgrade(
        echoEntries,
        new Request("http://localhost/api/echo?room=lobby", {
          headers: { upgrade: "websocket" },
        }),
        { ctx: {} },
      );
      expect(primitive?.status).toBe(426);
    } finally {
      globals.WebSocketPair = previous;
    }
  });
});
