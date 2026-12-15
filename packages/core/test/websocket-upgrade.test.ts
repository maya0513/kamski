import { describe, expect, it } from "vite-plus/test";
import type { IncomingMessage } from "node:http";
import {
  acceptWebSocket,
  prepareWebSocket,
  settleWebSocketUpgrade,
  type UpgradeSocket,
} from "../src/server/websocket.ts";

function fakeSocket(): {
  destroyed(): boolean;
  emit(event: string, chunk?: Buffer): void;
  ended(): boolean;
  socket: UpgradeSocket;
  written: (string | Buffer)[];
} {
  const written: (string | Buffer)[] = [];
  const listeners = new Map<string, ((chunk: Buffer) => void)[]>();
  let ended = false;
  let destroyed = false;
  return {
    destroyed: () => destroyed,
    emit(event: string, chunk: Buffer = Buffer.alloc(0)): void {
      for (const listener of listeners.get(event) ?? []) {
        listener(chunk);
      }
    },
    ended: () => ended,
    socket: {
      destroy(): void {
        destroyed = true;
      },
      end(): void {
        ended = true;
      },
      on(event: string, listener: (chunk: Buffer) => void): void {
        listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      },
      write(data: string | Buffer): boolean {
        written.push(data);
        return true;
      },
    },
    written,
  };
}

function request(): IncomingMessage {
  return { headers: { "sec-websocket-key": "key" } } as unknown as IncomingMessage;
}

function xorByte(left: number, right: number): number {
  let result = 0;
  let place = 1;
  let a = left;
  let b = right;
  for (let bit = 0; bit < 8; bit += 1) {
    if (a % 2 !== b % 2) {
      result += place;
    }
    a = Math.floor(a / 2);
    b = Math.floor(b / 2);
    place *= 2;
  }
  return result;
}

function clientTextFrame(text: string): Buffer {
  const payload = Buffer.from(text);
  const mask = [1, 2, 3, 4];
  const masked = Buffer.from(payload.map((byte, index) => xorByte(byte, mask[index % 4] ?? 0)));
  return Buffer.concat([Buffer.from([129, 128 + payload.length]), Buffer.from(mask), masked]);
}

describe("pending websocket upgrade", () => {
  it("buffers sends and inbound frames until accept writes the headers", () => {
    const fake = fakeSocket();
    const pending = prepareWebSocket(request(), fake.socket, clientTextFrame("head"));
    expect(pending).not.toBeNull();
    const messages: string[] = [];
    pending?.transport.onMessage((text) => {
      messages.push(text);
    });
    pending?.transport.send("connected");
    fake.emit("data", clientTextFrame("early"));
    expect(fake.written).toEqual([]);
    expect(messages).toEqual([]);
    pending?.accept({ headers: { "x-trace": "t1" }, setCookies: ["seen=1", "mode=live"] });
    const head = String(fake.written[0]);
    expect(head).toContain("HTTP/1.1 101 Switching Protocols");
    expect(head).toContain("x-trace: t1");
    expect(head).toContain("Set-Cookie: seen=1");
    expect(head).toContain("Set-Cookie: mode=live");
    expect(fake.written).toHaveLength(2);
    expect(messages).toEqual(["head", "early"]);
    pending?.transport.send("after");
    expect(fake.written).toHaveLength(3);
    pending?.accept({ headers: { "x-trace": "again" }, setCookies: [] });
    expect(fake.written).toHaveLength(3);
  });

  it("flushes a queued close after the 101 and ends the socket", () => {
    const fake = fakeSocket();
    const pending = prepareWebSocket(request(), fake.socket, Buffer.alloc(0));
    let closes = 0;
    pending?.transport.onClose(() => {
      closes += 1;
    });
    pending?.transport.send("bye");
    pending?.transport.close(1000, "done");
    pending?.transport.send("after close");
    expect(fake.written).toEqual([]);
    pending?.accept();
    expect(String(fake.written[0])).toContain("101 Switching Protocols");
    expect(fake.written).toHaveLength(3);
    expect(fake.ended()).toBe(true);
    expect(closes).toBe(1);
  });

  it("writes the rejection response instead of the 101", async () => {
    const fake = fakeSocket();
    const pending = prepareWebSocket(request(), fake.socket, Buffer.alloc(0));
    pending?.transport.send("never sent");
    const response = Response.json(
      { error: "response_validation_failed" },
      {
        headers: {
          connection: "keep-alive",
          "content-length": "999",
          "content-type": "application/json",
          "set-cookie": "seen=1",
          "transfer-encoding": "chunked",
          "x-trace": "t1",
        },
        status: 500,
      },
    );
    await pending?.reject(response);
    expect(fake.written).toHaveLength(1);
    const written = String(fake.written[0]);
    expect(written).toContain("HTTP/1.1 500");
    expect(written).toContain("x-trace: t1");
    expect(written).toContain("Set-Cookie: seen=1");
    expect(written).toContain("Connection: close");
    expect(written).not.toContain("content-length: 999");
    expect(written).toContain('{"error":"response_validation_failed"}');
    expect(fake.ended()).toBe(true);
    pending?.transport.send("after reject");
    pending?.transport.close();
    pending?.accept();
    await pending?.reject(new Response("again", { status: 500 }));
    expect(fake.written).toHaveLength(1);
  });

  it("stays silent when the peer leaves before the decision", async () => {
    const accepted = fakeSocket();
    const pendingAccept = prepareWebSocket(request(), accepted.socket, Buffer.alloc(0));
    pendingAccept?.transport.send("queued");
    accepted.emit("close");
    pendingAccept?.accept({ headers: { "x-trace": "t1" }, setCookies: [] });
    expect(accepted.written).toEqual([]);
    const rejected = fakeSocket();
    const pendingReject = prepareWebSocket(request(), rejected.socket, Buffer.alloc(0));
    rejected.emit("error");
    await pendingReject?.reject(new Response("no", { status: 403 }));
    expect(rejected.written).toEqual([]);
  });

  it("rejects unsafe and upgrade-owned accept headers", () => {
    const cases = [
      { headers: { "bad name": "v" }, setCookies: [] },
      { headers: { upgrade: "websocket" }, setCookies: [] },
      { headers: { "x-trace": "a\r\nb" }, setCookies: [] },
      { headers: {}, setCookies: ["a=b\r\nc"] },
    ];
    for (const headers of cases) {
      const fake = fakeSocket();
      const pending = prepareWebSocket(request(), fake.socket, Buffer.alloc(0));
      expect(() => pending?.accept(headers)).toThrow("websocket upgrade");
      expect(fake.written).toEqual([]);
    }
  });

  it("accepts immediately through acceptWebSocket", () => {
    const fake = fakeSocket();
    const transport = acceptWebSocket(request(), fake.socket, Buffer.alloc(0));
    expect(transport).not.toBeNull();
    expect(String(fake.written[0])).toContain("101 Switching Protocols");
  });

  it("settles boolean, null, accepted, and response results", async () => {
    const outcomes = await Promise.all(
      [
        true,
        false,
        null,
        { accepted: true as const, headers: { "x-trace": "t1" }, setCookies: ["seen=1"] },
        { response: new Response("no", { status: 403 }) },
      ].map(async (result) => {
        const fake = fakeSocket();
        const pending = prepareWebSocket(request(), fake.socket, Buffer.alloc(0));
        if (pending !== null) {
          await settleWebSocketUpgrade(pending, result);
        }
        return String(fake.written[0]).split("\r\n")[0] ?? "";
      }),
    );
    expect(outcomes).toEqual([
      "HTTP/1.1 101 Switching Protocols",
      "HTTP/1.1 426",
      "HTTP/1.1 426",
      "HTTP/1.1 101 Switching Protocols",
      "HTTP/1.1 403",
    ]);
  });
});
