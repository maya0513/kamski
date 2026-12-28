import { Duplex } from "node:stream";
import { describe, expect, it } from "vite-plus/test";
import { pendingSocket, writeSocketRefusal, writeSocketUpgrade } from "./server/node-socket.ts";
import { startServer } from "./server/node.ts";
import { builtRoot, entryBase, frame, upgrade } from "./coverage-rewrite.test-helpers.ts";

function fakeSocket(): { chunks: Buffer[]; ended(): boolean; socket: Duplex } {
  const chunks: Buffer[] = [];
  let ended = false;
  const socket = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding: string, callback: () => void) {
      chunks.push(Buffer.from(chunk));
      callback();
    },
  });
  socket.on("finish", () => {
    ended = true;
  });
  return { chunks, ended: () => ended, socket };
}

describe("pending socket", () => {
  it("queues sends and incoming frames until opened", async () => {
    const { chunks, socket } = fakeSocket();
    const pending = pendingSocket(socket, frame(1, Buffer.from("head"), true));
    const messages: string[] = [];
    pending.transport.onMessage((text) => messages.push(text));
    socket.emit("data", frame(1, Buffer.from("later"), true));
    pending.transport.send("early");
    expect(chunks).toEqual([]);
    expect(messages).toEqual([]);
    pending.open();
    expect(Buffer.concat(chunks).toString("utf8")).toContain("early");
    expect(messages).toEqual(["head", "later"]);
    pending.transport.send("late");
    expect(Buffer.concat(chunks).toString("utf8")).toContain("late");
    socket.emit("data", frame(1, Buffer.from("next"), true));
    expect(messages).toEqual(["head", "later", "next"]);
    pending.transport.close();
    await new Promise<void>((resolvePromise) => {
      socket.once("finish", resolvePromise);
    });
  });

  it("ends on open when closed while pending", async () => {
    const { chunks, socket } = fakeSocket();
    const pending = pendingSocket(socket, Buffer.alloc(0));
    pending.transport.send("queued");
    pending.transport.close();
    pending.open();
    expect(Buffer.concat(chunks).toString("utf8")).toContain("queued");
    await new Promise<void>((resolvePromise) => {
      socket.once("finish", resolvePromise);
    });
  });

  it("discards queued sends and ignores later sends and closes", () => {
    const { chunks, socket, ...fake } = fakeSocket();
    const pending = pendingSocket(socket, Buffer.alloc(0));
    pending.transport.send("dropped");
    pending.transport.close();
    pending.discard();
    socket.emit("error", new Error("socket boom"));
    pending.transport.send("also dropped");
    pending.transport.close();
    expect(chunks).toEqual([]);
    expect(fake.ended()).toBe(false);
  });

  it("notifies close handlers for close frames and socket close", () => {
    const { socket } = fakeSocket();
    const pending = pendingSocket(socket, Buffer.alloc(0));
    let closes = 0;
    pending.transport.onClose(() => {
      closes += 1;
    });
    pending.open();
    socket.emit("data", frame(8, Buffer.alloc(0), true));
    expect(closes).toBe(1);
    socket.emit("close");
    expect(closes).toBe(2);
  });
});

describe("socket upgrade responses", () => {
  it("writes declared headers and cookies on the upgrade", () => {
    const { chunks, socket } = fakeSocket();
    writeSocketUpgrade({
      accept: "accept-value",
      headers: { "x-live": "dogfooding" },
      setCookies: ["live=connected; Path=/"],
      socket,
    });
    const text = Buffer.concat(chunks).toString("utf8");
    expect(text).toContain("HTTP/1.1 101 Switching Protocols");
    expect(text).toContain("x-live: dogfooding");
    expect(text).toContain("set-cookie: live=connected; Path=/");
  });

  it("writes a refusal response with its headers and cookies", async () => {
    const { chunks, socket } = fakeSocket();
    const response = new Response("forbidden", {
      headers: {
        connection: "keep-alive",
        "content-length": "999",
        "x-reason": "origin",
      },
      status: 403,
      statusText: "Forbidden",
    });
    response.headers.append("set-cookie", "a=1; Path=/");
    response.headers.append("set-cookie", "b=2; Path=/");
    await writeSocketRefusal(socket, response);
    const text = Buffer.concat(chunks).toString("utf8");
    expect(text).toContain("HTTP/1.1 403 Forbidden");
    expect(text).toContain("x-reason: origin");
    expect(text).toContain("set-cookie: a=1; Path=/");
    expect(text).toContain("set-cookie: b=2; Path=/");
    expect(text).toContain("content-length: 9");
    expect(text).not.toContain("keep-alive");
    expect(text.endsWith("forbidden")).toBe(true);
  });

  it("carries accepted headers and refusals through the node server", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export async function executeBackend() { return null; }",
      [
        "export async function executeSocket(request, transport) {",
        "  const { pathname } = new URL(request.url);",
        "  if (pathname === '/refuse') {",
        "    transport.send('never');",
        "    const response = new Response('no', { status: 403, statusText: 'Forbidden' });",
        "    response.headers.append('set-cookie', 'refused=1; Path=/');",
        "    return { response };",
        "  }",
        "  transport.send('connected');",
        "  return { accepted: true, headers: { 'x-live': 'dogfooding' }, setCookies: ['live=connected; Path=/'] };",
        "}",
      ].join("\n"),
    ]);
    const server = await startServer(root, { port: 0 });
    try {
      const accepted = await upgrade(server.port, "/echo");
      await accepted.received.waitFor(20);
      const acceptedText = accepted.received.data().toString("utf8");
      expect(acceptedText).toContain("101");
      expect(acceptedText).toContain("x-live: dogfooding");
      expect(acceptedText).toContain("set-cookie: live=connected; Path=/");
      expect(acceptedText.indexOf("101")).toBeLessThan(acceptedText.indexOf("connected"));
      accepted.socket.write(frame(8, Buffer.alloc(0), true));
      await new Promise<void>((resolvePromise) => {
        accepted.socket.once("close", resolvePromise);
      });
      const refused = await upgrade(server.port, "/refuse");
      await refused.received.waitFor(20);
      const refusedText = refused.received.data().toString("utf8");
      expect(refusedText).toContain("403");
      expect(refusedText).toContain("set-cookie: refused=1; Path=/");
      expect(refusedText).not.toContain("never");
      await new Promise<void>((resolvePromise) => {
        refused.socket.once("close", resolvePromise);
      });
    } finally {
      await server.close();
    }
  });
});
