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

describe("socket message and origin edges", () => {
  it("closes on non-JSON, explicit close, and async listener failure", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: {
          headers: v.object({ "x-room": v.string() }),
          params: v.object({ id: v.string() }),
        },
        method: "GET",
        output: socket({ receive: v.string(), send: v.string() }),
        path: "/api/rooms/[id]",
      },
      (input, _ctx, _resolved, socket) => {
        socket.send(`${input.params.id}:${input.headers["x-room"]}`);
        socket.onMessage(async (message) => {
          if (message === "boom") {
            throw new Error("async boom");
          }
          if (message === "bye") {
            socket.close();
          }
        });
      },
    );
    const fake = fakeTransport();
    const result = await dispatchSocket(
      routeEntries([endpoint]),
      new Request("http://localhost/api/rooms/lobby", { headers: { "x-room": "main" } }),
      { ctx: {}, transport: fake.transport },
    );
    expect(result).toEqual({ accepted: true });
    expect(fake.sent).toEqual([JSON.stringify("lobby:main")]);
    fake.receive(JSON.stringify("bye"));
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 0);
    });
    expect(fake.closed.at(-1)).toEqual([1000, ""]);
    const booming = fakeTransport();
    await dispatchSocket(
      routeEntries([endpoint]),
      new Request("http://localhost/api/rooms/lobby", { headers: { "x-room": "main" } }),
      { ctx: {}, transport: booming.transport },
    );
    booming.receive(JSON.stringify("boom"));
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 0);
    });
    expect(booming.closed.at(-1)).toEqual([1011, "internal error"]);
    const second = fakeTransport();
    await dispatchSocket(
      routeEntries([endpoint]),
      new Request("http://localhost/api/rooms/lobby", { headers: { "x-room": "main" } }),
      { ctx: {}, transport: second.transport },
    );
    second.receive("not json");
    expect(second.closed.at(-1)).toEqual([1003, "message must be JSON"]);
    const badOrigin = await dispatchSocket(
      routeEntries([endpoint]),
      new Request("http://localhost/api/rooms/lobby", {
        headers: { origin: "not a url", "x-room": "main" },
      }),
      { ctx: {}, transport: fake.transport },
    );
    expect(badOrigin).toMatchObject({ response: { status: 403 } });
    const entries = routeEntries([endpoint]);
    const mismatched = [{ ...entries[0], auth: "required" }] as typeof entries;
    const forbidden = await dispatchSocket(
      mismatched,
      new Request("http://localhost/api/rooms/lobby", { headers: { "x-room": "main" } }),
      { ctx: {}, transport: fake.transport },
    );
    expect(forbidden).toMatchObject({ response: { status: 403 } });
  });
});

describe("socket handler failure", () => {
  it("closes when the handler rejects and notifies close listeners", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive: v.string(), send: v.string() }),
        path: "/api/rejecting",
      },
      async (_input, _ctx, _resolved, socket) => {
        socket.onClose(() => {});
        throw new Error("handler boom");
      },
    );
    const fake = fakeTransport();
    await dispatchSocket(routeEntries([endpoint]), new Request("http://localhost/api/rejecting"), {
      ctx: {},
      transport: fake.transport,
    });
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 0);
    });
    expect(fake.closed.at(-1)).toEqual([1011, "internal error"]);
    fake.drop();
    fake.drop();
    const optionalHeader = v.optional(v.string());
    const closing = defineEndpoint(
      {
        auth: "public",
        input: { headers: v.object({ "x-opt": optionalHeader }) },
        method: "GET",
        output: socket({ receive: v.string(), send: v.string() }),
        path: "/api/closing",
      },
      (_input, _ctx, _resolved, socket) => {
        socket.onClose(() => {
          socket.send("after close");
        });
      },
    );
    const second = fakeTransport();
    await dispatchSocket(routeEntries([closing]), new Request("http://localhost/api/closing"), {
      ctx: {},
      transport: second.transport,
    });
    second.drop();
  });

  it("ignores a pair constructor returning a primitive", async () => {
    const globals = globalThis as Record<string, unknown>;
    const previous = globals.WebSocketPair;
    const primitive: unknown = null;
    globals.WebSocketPair = function WebSocketPair() {
      return primitive;
    };
    try {
      const response = await dispatchSocketUpgrade(
        echoEntries,
        new Request("http://localhost/api/echo?room=lobby", {
          headers: { upgrade: "websocket" },
        }),
        { ctx: {} },
      );
      expect(response?.status).toBe(426);
    } finally {
      globals.WebSocketPair = previous;
    }
  });
});

describe("socket single requirement", () => {
  it("accepts with one requirement and no dependencies", async () => {
    const user = defineRequirement("solo", async () => ({ ok: true, value: "mei" }));
    const endpoint = defineEndpoint(
      {
        auth: { requires: [user] },
        method: "GET",
        output: socket({ receive: v.string(), send: v.string() }),
        path: "/api/solo",
      },
      (_input, _ctx, [name], socket) => {
        socket.send(name);
      },
    );
    const fake = fakeTransport();
    const result = await dispatchSocket(
      routeEntries([endpoint]),
      new Request("http://localhost/api/solo"),
      { ctx: {}, transport: fake.transport },
    );
    expect(result).toEqual({ accepted: true });
    expect(fake.sent).toEqual([JSON.stringify("mei")]);
  });
});
