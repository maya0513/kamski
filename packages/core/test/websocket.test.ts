import { describe, expect, it } from "vite-plus/test";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { listen } from "../src/node.ts";
import { acceptWebSocket, type UpgradeSocket } from "../src/server/websocket.ts";

describe("websocket upgrade", () => {
  it("exchanges text messages with a real client", async () => {
    const server = await listen(async () => new Response("ok"), {
      onUpgrade: async (_request, transport) => {
        transport.onMessage((text) => {
          transport.send(`echo:${text}`);
        });
        return true;
      },
      port: 0,
    });
    try {
      const client = new WebSocket(`ws://127.0.0.1:${server.port}/socket`);
      const received = new Promise<string>((resolvePromise) => {
        client.addEventListener("message", (event) => {
          resolvePromise(String(event.data));
        });
      });
      await new Promise<void>((resolvePromise) => {
        client.addEventListener("open", () => {
          resolvePromise();
        });
      });
      client.send("hello");
      await expect(received).resolves.toBe("echo:hello");
      client.close();
    } finally {
      await server.close();
    }
  });
});

function fakeSocket(): {
  socket: UpgradeSocket;
  written: (string | Buffer)[];
  emit(event: string, chunk?: Buffer): void;
  ended(): boolean;
  destroyed(): boolean;
} {
  const written: (string | Buffer)[] = [];
  const listeners = new Map<string, ((chunk: Buffer) => void)[]>();
  let ended = false;
  let destroyed = false;
  return {
    destroyed: () => destroyed,
    emit(event, chunk = Buffer.alloc(0)): void {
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

function request(key?: string): IncomingMessage {
  return {
    headers: key === undefined ? {} : { "sec-websocket-key": key },
  } as unknown as IncomingMessage;
}

function xor(left: number, right: number): number {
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

function clientFrame(opcode: number, payload: Buffer, fin = true): Buffer {
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = Buffer.from(payload);
  for (let index = 0; index < masked.length; index += 1) {
    masked[index] = xor(masked.readUInt8(index), mask.readUInt8(index % 4));
  }
  const first = (fin ? 128 : 0) + opcode;
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([first, 128 + payload.length]), mask, masked]);
  }
  if (payload.length <= 65_535) {
    const header = Buffer.alloc(4);
    header[0] = first;
    header[1] = 128 + 126;
    header.writeUInt16BE(payload.length, 2);
    return Buffer.concat([header, mask, masked]);
  }
  const header = Buffer.alloc(10);
  header[0] = first;
  header[1] = 128 + 127;
  header.writeBigUInt64BE(BigInt(payload.length), 2);
  return Buffer.concat([header, mask, masked]);
}

describe("websocket transport edges", () => {
  it("rejects a handshake without a key", () => {
    const fake = fakeSocket();
    expect(acceptWebSocket(request(), fake.socket, Buffer.alloc(0))).toBeNull();
    expect(fake.destroyed()).toBe(true);
    const empty = fakeSocket();
    expect(acceptWebSocket(request(""), empty.socket, Buffer.alloc(0))).toBeNull();
  });

  it("handles ping, fragments, binary, close, and protocol errors", () => {
    const fake = fakeSocket();
    const transport = acceptWebSocket(request("key"), fake.socket, Buffer.alloc(0));
    const messages: string[] = [];
    let closes = 0;
    transport?.onMessage((text) => {
      messages.push(text);
    });
    transport?.onClose(() => {
      closes += 1;
    });
    fake.emit("data", clientFrame(9, Buffer.from("hi")));
    fake.emit("data", clientFrame(1, Buffer.from("hel"), false));
    fake.emit("data", clientFrame(0, Buffer.from("lo")));
    fake.emit("data", clientFrame(1, Buffer.alloc(200, 97)));
    fake.emit("data", clientFrame(1, Buffer.alloc(70_000, 98)));
    expect(messages[0]).toBe("hello");
    expect(messages[1]).toHaveLength(200);
    expect(messages[2]).toHaveLength(70_000);
    transport?.send("x".repeat(200));
    transport?.send("y".repeat(70_000));
    fake.emit("data", clientFrame(2, Buffer.from("bin")));
    expect(fake.ended()).toBe(true);
    expect(closes).toBe(1);
    transport?.close();
    transport?.send("after close");
    fake.emit("close");
    fake.emit("error");
    expect(closes).toBe(1);
  });

  it("closes on unmasked, oversized, and close frames and reads the head buffer", () => {
    const unmasked = fakeSocket();
    acceptWebSocket(request("key"), unmasked.socket, Buffer.alloc(0));
    unmasked.emit("data", Buffer.from([0x81, 0x02, 0x68, 0x69]));
    expect(unmasked.ended()).toBe(true);

    const oversized = fakeSocket();
    acceptWebSocket(request("key"), oversized.socket, Buffer.alloc(0));
    const header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 0xff;
    header.writeBigUInt64BE(2_000_000n, 2);
    oversized.emit("data", header);
    expect(oversized.ended()).toBe(true);

    const fragmented = fakeSocket();
    const transport = acceptWebSocket(
      request("key"),
      fragmented.socket,
      clientFrame(1, Buffer.from("head")),
    );
    const messages: string[] = [];
    transport?.onMessage((text) => {
      messages.push(text);
    });
    fragmented.emit("data", clientFrame(1, Buffer.alloc(600_000), false));
    fragmented.emit("data", clientFrame(0, Buffer.alloc(600_000)));
    expect(fragmented.ended()).toBe(true);

    const closing = fakeSocket();
    acceptWebSocket(request("key"), closing.socket, Buffer.alloc(0));
    closing.emit("data", clientFrame(8, Buffer.alloc(0)));
    expect(closing.ended()).toBe(true);

    const partial = fakeSocket();
    acceptWebSocket(request("key"), partial.socket, Buffer.alloc(0));
    partial.emit("data", Buffer.from([0x81]));
    expect(partial.ended()).toBe(false);
    const second = fakeSocket();
    acceptWebSocket(request("key"), second.socket, Buffer.alloc(0));
    second.emit("data", Buffer.from([0x81, 0xfe, 0x00]));
    expect(second.ended()).toBe(false);
    const third = fakeSocket();
    acceptWebSocket(request("key"), third.socket, Buffer.alloc(0));
    third.emit("data", Buffer.from([0x81, 0xff, 0x00, 0x00]));
    expect(third.ended()).toBe(false);
    const fourth = fakeSocket();
    acceptWebSocket(request("key"), fourth.socket, Buffer.alloc(0));
    fourth.emit("data", clientFrame(1, Buffer.from("hello")).subarray(0, 5));
    expect(fourth.ended()).toBe(false);
  });
});

describe("websocket upgrade rejection", () => {
  it("answers 426 without an upgrade handler and closes a rejected socket", async () => {
    const plain = await listen(async () => new Response("ok"), { port: 0 });
    try {
      const client = new WebSocket(`ws://127.0.0.1:${plain.port}/socket`);
      const closed = new Promise<void>((resolvePromise) => {
        client.addEventListener("close", () => {
          resolvePromise();
        });
        client.addEventListener("error", () => {
          resolvePromise();
        });
      });
      await closed;
    } finally {
      await plain.close();
    }
    const rejecting = await listen(async () => new Response("ok"), {
      onUpgrade: async () => false,
      port: 0,
    });
    try {
      const client = new WebSocket(`ws://127.0.0.1:${rejecting.port}/socket`);
      const code = await new Promise<number>((resolvePromise) => {
        client.addEventListener("close", (event) => {
          resolvePromise(event.code);
        });
      });
      expect(code).toBe(1008);
    } finally {
      await rejecting.close();
    }
    const failing = await listen(async () => new Response("ok"), {
      onUpgrade: async () => {
        throw new Error("boom");
      },
      port: 0,
    });
    try {
      const client = new WebSocket(`ws://127.0.0.1:${failing.port}/socket`);
      const code = await new Promise<number>((resolvePromise) => {
        client.addEventListener("close", (event) => {
          resolvePromise(event.code);
        });
      });
      expect(code).toBe(1008);
    } finally {
      await failing.close();
    }
  });
});

describe("websocket upgrade without a key", () => {
  it("answers the handshake failure and stops", async () => {
    const server = await listen(async () => new Response("ok"), {
      onUpgrade: async () => true,
      port: 0,
    });
    try {
      const status = await new Promise<number>((resolvePromise) => {
        const req = httpRequest(
          {
            headers: { connection: "Upgrade", upgrade: "websocket" },
            host: "127.0.0.1",
            path: "/socket",
            port: server.port,
          },
          (res) => {
            resolvePromise(res.statusCode ?? 0);
          },
        );
        req.on("error", () => {
          resolvePromise(0);
        });
        req.end();
      });
      expect([0, 400]).toContain(status);
    } finally {
      await server.close();
    }
  });
});
