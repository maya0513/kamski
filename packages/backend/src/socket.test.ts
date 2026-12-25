import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  defineEndpoint,
  dispatchRequest,
  dispatchSocket,
  routeEntries,
  socket,
  withResponse,
} from "./index.ts";
import { dispatchSocketUpgrade, socketResponseFor } from "./endpoints/socket-dispatch.ts";
import { workersSocketPair } from "./socket.ts";
import { fakeTransport } from "./socket.test-helpers.ts";

const roomQuery = v.object({ room: v.string() });

function WorkersPair(this: Record<string, unknown>): void {
  this["0"] = makeWorkersSocket();
  this["1"] = makeWorkersSocket();
}

const makeWorkersSocket = (): Record<string, unknown> => ({
  accept: () => undefined,
  addEventListener: () => undefined,
  close: () => undefined,
  send: () => undefined,
});
const echoMessages = socket({
  receive: v.object({ text: v.string() }),
  send: v.object({ room: v.string(), text: v.string() }),
});
const echo = defineEndpoint(
  {
    auth: "public",
    input: { query: roomQuery },
    method: "GET",
    output: echoMessages,
    path: "/api/echo",
  },
  (input, _ctx, _resolved, socket) => {
    expect("socket" in input).toBe(false);
    socket.onMessage((message) => {
      socket.send({ room: input.query.room, text: message.text });
    });
  },
);

describe("socket endpoints", () => {
  it("validates messages in both directions over a transport", async () => {
    const fake = fakeTransport();
    const result = await dispatchSocket(
      routeEntries([echo]),
      new Request("http://localhost/api/echo?room=lobby"),
      { ctx: {}, transport: fake.transport },
    );
    expect(result).toEqual({ accepted: true, headers: {}, setCookies: [] });
    fake.receive(JSON.stringify({ text: "hello" }));
    expect(fake.sent).toEqual([JSON.stringify({ room: "lobby", text: "hello" })]);
    fake.receive(JSON.stringify({ text: 42 }));
    expect(fake.closed).toEqual([[1003, "message failed its declared schema"]]);
  });

  it("rejects a cross-origin connection and a bad query before accepting", async () => {
    const fake = fakeTransport();
    const crossOrigin = await dispatchSocket(
      routeEntries([echo]),
      new Request("http://localhost/api/echo?room=lobby", {
        headers: { origin: "https://evil.example" },
      }),
      { ctx: {}, transport: fake.transport },
    );
    expect(crossOrigin).toMatchObject({ response: { status: 403 } });
    const badQuery = await dispatchSocket(
      routeEntries([echo]),
      new Request("http://localhost/api/echo"),
      { ctx: {}, transport: fake.transport },
    );
    expect(badQuery).toMatchObject({ response: { status: 400 } });
  });

  it("answers 426 without an upgrade and 426 on Node without a pair", async () => {
    const plain = await dispatchRequest(
      routeEntries([echo]),
      new Request("http://localhost/api/echo?room=lobby"),
      { ctx: {} },
    );
    expect(plain?.status).toBe(426);
    await expect(plain?.json()).resolves.toEqual({ error: "upgrade_required" });
    const upgrade = await dispatchRequest(
      routeEntries([echo]),
      new Request("http://localhost/api/echo?room=lobby", {
        headers: { upgrade: "websocket" },
      }),
      { ctx: {} },
    );
    expect(upgrade?.status).toBe(426);
  });

  it("rejects socket declarations that do not fit the shape", () => {
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          method: "POST",
          output: socket({ receive: v.string(), send: v.string() }),
          path: "/api/bad",
        } as never,
        () => {},
      ),
    ).toThrow('a socket endpoint declares method "GET"');
  });
});

describe("socket handler response shape", () => {
  it("fails an async handler that resolves withResponse", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { query: roomQuery },
        method: "GET",
        output: echoMessages,
        path: "/api/late",
      },
      (async () => withResponse(undefined, { headers: { "x-a": "1" } })) as never,
    );
    const fake = fakeTransport();
    await dispatchSocket(
      routeEntries([endpoint]),
      new Request("http://localhost/api/late?room=x"),
      {
        ctx: {},
        transport: fake.transport,
      },
    );
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(fake.closed).toEqual([[1011, "internal error"]]);
  });

  it("constructs the workers pair without arguments", () => {
    const calls: unknown[][] = [];
    function Pair(this: Record<string, unknown>, ...args: unknown[]): void {
      calls.push(args);
      this["0"] = makeWorkersSocket();
      this["1"] = makeWorkersSocket();
    }
    Reflect.set(globalThis, "WebSocketPair", Pair);
    try {
      expect(workersSocketPair()).not.toBeNull();
      expect(calls).toEqual([[]]);
    } finally {
      Reflect.deleteProperty(globalThis, "WebSocketPair");
    }
  });
});

describe("socket upgrade requirement", () => {
  it("answers 426 with the upgrade_required error without an upgrade header", async () => {
    const response = await socketResponseFor(
      routeEntries([echo])[0] as never,
      new Request("http://localhost/api/echo?room=lobby"),
      { ctx: {} },
    );
    expect(response?.status).toBe(426);
    await expect(response?.json()).resolves.toEqual({ error: "upgrade_required" });
  });
});

describe("socket async handler completion", () => {
  it("does not fail an async handler that resolves plainly", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { query: roomQuery },
        method: "GET",
        output: echoMessages,
        path: "/api/plain",
      },
      async () => undefined,
    );
    const fake = fakeTransport();
    await dispatchSocket(
      routeEntries([endpoint]),
      new Request("http://localhost/api/plain?room=x"),
      {
        ctx: {},
        transport: fake.transport,
      },
    );
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(fake.closed).toEqual([]);
  });
});

describe("socketResponseFor without upgrade but with a pair", () => {
  it("does not invoke the handler", async () => {
    Reflect.set(globalThis, "WebSocketPair", WorkersPair);
    try {
      let called = false;
      const endpoint = defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: echoMessages,
          path: "/api/no-upgrade",
        },
        () => {
          called = true;
        },
      );
      const response = await socketResponseFor(
        routeEntries([endpoint])[0] as never,
        new Request("http://localhost/api/no-upgrade?room=x"),
        { ctx: {} },
      );
      expect(response?.status).toBe(426);
      await expect(response?.json()).resolves.toEqual({ error: "upgrade_required" });
      expect(called).toBe(false);
    } finally {
      Reflect.deleteProperty(globalThis, "WebSocketPair");
    }
  });
});

describe("dispatchSocketUpgrade without a pair", () => {
  it("answers 426 with the upgrade_required error", async () => {
    Reflect.deleteProperty(globalThis, "WebSocketPair");
    const response = await dispatchSocketUpgrade(
      routeEntries([echo]),
      new Request("http://localhost/api/echo?room=lobby", {
        headers: { upgrade: "websocket" },
      }),
      { ctx: {} },
    );
    expect(response?.status).toBe(426);
    await expect(response?.json()).resolves.toEqual({ error: "upgrade_required" });
  });
});

describe("dispatchSocketUpgrade unsupported upgrade", () => {
  it("answers 426 with the upgrade_required error when the 101 response cannot be built", async () => {
    Reflect.set(globalThis, "WebSocketPair", WorkersPair);
    try {
      const response = await dispatchSocketUpgrade(
        routeEntries([echo]),
        new Request("http://localhost/api/echo?room=lobby", {
          headers: { upgrade: "websocket" },
        }),
        { ctx: {} },
      );
      expect(response?.status).toBe(426);
      await expect(response?.json()).resolves.toEqual({ error: "upgrade_required" });
    } finally {
      Reflect.deleteProperty(globalThis, "WebSocketPair");
    }
  });
});
