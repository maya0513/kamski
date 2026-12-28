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
