import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  defineEndpoint,
  dispatchRequest,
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

const roomQuery = v.object({ room: v.string() });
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
    expect(result).toEqual({ accepted: true });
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
