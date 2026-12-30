import { describe, expect, it } from "vite-plus/test";
import { acceptWebSocket, prepareWebSocket } from "./server/websocket.ts";
import { clientFrame, fakeSocket, request } from "./websocket.test-helpers.ts";

function opened(): ReturnType<typeof fakeSocket> & { messages: string[] } {
  const fake = fakeSocket();
  const transport = acceptWebSocket(request("key"), fake.socket, Buffer.alloc(0));
  const messages: string[] = [];
  transport?.onMessage((text) => {
    messages.push(text);
  });
  return { ...fake, messages };
}

function closeCodeOf(session: ReturnType<typeof opened>): number {
  const frames = session.written.filter((entry): entry is Buffer => Buffer.isBuffer(entry));
  const last = frames.at(-1) ?? Buffer.alloc(0);
  expect(last.readUInt8(0)).toBe(136);
  return last.readUInt16BE(2);
}

describe("websocket protocol validation", () => {
  it("closes on reserved bits, reserved opcodes, and non-minimal lengths", () => {
    const rsv = opened();
    rsv.emit("data", Buffer.from([193, 0x80, 1, 2, 3, 4]));
    expect(rsv.ended()).toBe(true);
    const reserved = opened();
    reserved.emit("data", clientFrame(3, Buffer.from("x")));
    expect(reserved.ended()).toBe(true);
    const short126 = opened();
    short126.emit(
      "data",
      Buffer.concat([Buffer.from([129, 254, 0, 2, 1, 2, 3, 4]), Buffer.from([105, 107])]),
    );
    expect(short126.ended()).toBe(true);
    const short127 = opened();
    const header = Buffer.alloc(10);
    header[0] = 129;
    header[1] = 255;
    header.writeBigUInt64BE(2n, 2);
    short127.emit("data", Buffer.concat([header, Buffer.from([1, 2, 3, 4, 105, 107])]));
    expect(short127.ended()).toBe(true);
  });

  it("closes on fragmented or oversized control frames and ignores pong", () => {
    const fragmentedPing = opened();
    fragmentedPing.emit("data", clientFrame(9, Buffer.from("hi"), false));
    expect(fragmentedPing.ended()).toBe(true);
    const longPing = opened();
    longPing.emit("data", clientFrame(9, Buffer.alloc(126, 97)));
    expect(longPing.ended()).toBe(true);
    const pong = opened();
    pong.emit("data", clientFrame(10, Buffer.from("hi")));
    pong.emit("data", clientFrame(1, Buffer.from("ok")));
    expect(pong.messages).toEqual(["ok"]);
    expect(pong.ended()).toBe(false);
  });

  it("closes on fragment state errors, a one-byte close, and invalid UTF-8", () => {
    const continuation = opened();
    continuation.emit("data", clientFrame(0, Buffer.from("x")));
    expect(continuation.ended()).toBe(true);
    const nestedText = opened();
    nestedText.emit("data", clientFrame(1, Buffer.from("a"), false));
    nestedText.emit("data", clientFrame(1, Buffer.from("b")));
    expect(nestedText.ended()).toBe(true);
    const nestedBinary = opened();
    nestedBinary.emit("data", clientFrame(1, Buffer.from("a"), false));
    nestedBinary.emit("data", clientFrame(2, Buffer.from("b")));
    expect(nestedBinary.ended()).toBe(true);
    const close = opened();
    close.emit("data", clientFrame(8, Buffer.from([3])));
    expect(close.ended()).toBe(true);
    const invalidUtf8 = opened();
    invalidUtf8.emit("data", clientFrame(1, Buffer.from([255])));
    expect(invalidUtf8.ended()).toBe(true);
    expect(invalidUtf8.messages).toEqual([]);
  });

  it("reads frames split across chunks and many small chunks", () => {
    const split = opened();
    split.emit("data", Buffer.alloc(0));
    for (const byte of clientFrame(1, Buffer.from("split message"))) {
      split.emit("data", Buffer.from([byte]));
    }
    expect(split.messages).toEqual(["split message"]);
    const many = opened();
    for (let index = 0; index < 1100; index += 1) {
      many.emit("data", clientFrame(9, Buffer.from("x")));
    }
    many.emit("data", clientFrame(1, Buffer.from("done")));
    expect(many.messages).toEqual(["done"]);
  });

  it("drains many chunks buffered before the upgrade is accepted", () => {
    const fake = fakeSocket();
    const pending = prepareWebSocket(request("key"), fake.socket, Buffer.alloc(0));
    const messages: string[] = [];
    pending?.transport.onMessage((text) => {
      messages.push(text);
    });
    for (let index = 0; index < 1100; index += 1) {
      fake.emit("data", clientFrame(9, Buffer.from("x")));
    }
    fake.emit("data", clientFrame(1, Buffer.from("done")));
    pending?.accept();
    expect(messages).toEqual(["done"]);
  });

  it("bounds bytes buffered before the upgrade is accepted", () => {
    const fake = fakeSocket();
    const pending = prepareWebSocket(request("key"), fake.socket, Buffer.alloc(0));
    expect(pending).not.toBeNull();
    fake.emit("data", Buffer.alloc(1_048_591, 97));
    expect(fake.destroyed()).toBe(true);
    fake.emit("data", Buffer.alloc(10, 97));
    expect(fake.destroyed()).toBe(true);
  });
});

describe("websocket lifecycle edges", () => {
  it("closes from the server side and notifies once", () => {
    const fake = fakeSocket();
    const transport = acceptWebSocket(request("key"), fake.socket, Buffer.alloc(0));
    const closes: string[] = [];
    transport?.onClose(() => {
      closes.push("closed");
    });
    transport?.close(1001, "going away");
    expect(fake.ended()).toBe(true);
    fake.emit("close");
    fake.emit("close");
    expect(closes).toEqual(["closed"]);
  });

  it("reassembles a message across fragmented continuations", () => {
    const session = opened();
    session.emit("data", clientFrame(1, Buffer.from("hel"), false));
    session.emit("data", clientFrame(0, Buffer.from("l"), false));
    session.emit("data", clientFrame(0, Buffer.from("o"), true));
    expect(session.messages).toEqual(["hello"]);
  });

  it("rejects a frame announcing an oversized 64-bit length", () => {
    const session = opened();
    const header = Buffer.alloc(10);
    header[0] = 129;
    header[1] = 255;
    header.writeBigUInt64BE(2_000_000n, 2);
    session.emit("data", header);
    expect(session.ended()).toBe(true);
  });
});

describe("websocket guard edges", () => {
  it("ignores sends and invalid frames after close", () => {
    const fake = fakeSocket();
    const transport = acceptWebSocket(request("key"), fake.socket, Buffer.alloc(0));
    transport?.close(1000, "done");
    const writtenAfterClose = fake.written.length;
    transport?.send("late");
    fake.emit("data", clientFrame(2, Buffer.from("x")));
    expect(fake.written.length).toBe(writtenAfterClose);
  });

  it("fails an accepted upgrade on a buffered invalid frame", () => {
    const fake = fakeSocket();
    const pending = prepareWebSocket(request("key"), fake.socket, Buffer.alloc(0));
    const closes: string[] = [];
    pending?.transport.onClose(() => {
      closes.push("closed");
    });
    fake.emit("data", clientFrame(2, Buffer.from("x")));
    expect(closes).toEqual([]);
    pending?.accept();
    expect(closes).toEqual(["closed"]);
    expect(fake.ended()).toBe(true);
  });

  it("rejects a non-minimal 64-bit length form", () => {
    const session = opened();
    const header = Buffer.alloc(10);
    header[0] = 129;
    header[1] = 255;
    header.writeBigUInt64BE(100n, 2);
    session.emit("data", header);
    expect(session.ended()).toBe(true);
  });
});

describe("websocket rejection edges", () => {
  it("writes a rejection without a status text", async () => {
    const fake = fakeSocket();
    const pending = prepareWebSocket(request("key"), fake.socket, Buffer.alloc(0));
    await pending?.reject(new Response("no", { status: 403, statusText: "" }));
    expect(String(fake.written[0])).toContain("HTTP/1.1 403\r\n");
    const named = fakeSocket();
    const namedPending = prepareWebSocket(request("key"), named.socket, Buffer.alloc(0));
    await namedPending?.reject(new Response("no", { status: 403, statusText: "Forbidden" }));
    expect(String(named.written[0])).toContain("HTTP/1.1 403 Forbidden\r\n");
  });
});

describe("websocket close codes", () => {
  it("answers ping with pong carrying the same payload", () => {
    const session = opened();
    session.emit("data", clientFrame(9, Buffer.from("still here")));
    const frames = session.written.filter((entry): entry is Buffer => Buffer.isBuffer(entry));
    const pong = frames.at(-1) ?? Buffer.alloc(0);
    expect(pong.readUInt8(0)).toBe(138);
    expect(pong.subarray(2).toString()).toBe("still here");
    expect(session.ended()).toBe(false);
  });

  it("closes unmasked and reserved frames with 1002", () => {
    const unmasked = opened();
    unmasked.emit("data", Buffer.from([129, 2, 104, 105]));
    expect(closeCodeOf(unmasked)).toBe(1002);
    const reserved = opened();
    reserved.emit("data", clientFrame(3, Buffer.from("x")));
    expect(closeCodeOf(reserved)).toBe(1002);
    const badClose = opened();
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(1006, 0);
    badClose.emit("data", clientFrame(8, payload));
    expect(closeCodeOf(badClose)).toBe(1002);
  });

  it("closes binary messages with 1003 and invalid UTF-8 with 1007", () => {
    const binary = opened();
    binary.emit("data", clientFrame(2, Buffer.from([1, 2])));
    expect(closeCodeOf(binary)).toBe(1003);
    const invalid = opened();
    invalid.emit("data", clientFrame(1, Buffer.from([255])));
    expect(closeCodeOf(invalid)).toBe(1007);
    const badReason = opened();
    badReason.emit("data", clientFrame(8, Buffer.from([3, 232, 255])));
    expect(closeCodeOf(badReason)).toBe(1007);
  });

  it("closes oversized messages with 1009", () => {
    const announced = opened();
    const header = Buffer.alloc(10);
    header[0] = 129;
    header[1] = 255;
    header.writeBigUInt64BE(2_000_000n, 2);
    announced.emit("data", header);
    expect(closeCodeOf(announced)).toBe(1009);
    const fragmented = opened();
    fragmented.emit("data", clientFrame(1, Buffer.alloc(600_000, 97), false));
    fragmented.emit("data", clientFrame(0, Buffer.alloc(600_000, 98), true));
    expect(closeCodeOf(fragmented)).toBe(1009);
    expect(fragmented.messages).toEqual([]);
  });

  it("accepts only registered and application close codes", () => {
    for (const code of [1014, 3000, 4999]) {
      const session = opened();
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(code, 0);
      session.emit("data", clientFrame(8, payload));
      expect(closeCodeOf(session)).toBe(code);
    }
    for (const code of [999, 1004, 1005, 1015, 2999, 5000]) {
      const session = opened();
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(code, 0);
      session.emit("data", clientFrame(8, payload));
      expect(closeCodeOf(session)).toBe(1002);
    }
  });

  it("echoes a valid close frame", () => {
    const session = opened();
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(1000, 0);
    const bye = Buffer.concat([payload, Buffer.from("bye")]);
    session.emit("data", clientFrame(8, bye));
    expect(closeCodeOf(session)).toBe(1000);
    expect(session.ended()).toBe(true);
  });
});
