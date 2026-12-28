import { mkdtemp } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { handleDevUpgrade } from "./dev/dev-upgrade.ts";
import { fakeDevContext, fakeModule } from "./dev.test-helpers.ts";

interface Transport {
  close(): void;
  onClose(handler: () => void): void;
  onMessage(handler: (text: string) => void): void;
  send(text: string): void;
}

function fakeState(executeSocket: (request: Request, transport: Transport) => Promise<unknown>) {
  const module = fakeModule({ executeSocket } as never);
  return {
    buildModule: module,
    config: resolveConfig(),
    feeds: new Map(),
    hasError: false,
    hasNotfound: false,
    module,
    pages: null,
    stylesheets: [],
  } as never;
}

function fakeSocket(): { chunks: Buffer[]; socket: Duplex } {
  const chunks: Buffer[] = [];
  const socket = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding: string, callback: () => void) {
      chunks.push(Buffer.from(chunk));
      callback();
    },
  });
  return { chunks, socket };
}

async function upgrade(
  executeSocket: (request: Request, transport: Transport) => Promise<unknown>,
  head: Buffer = Buffer.alloc(0),
): Promise<{ chunks: Buffer[]; socket: Duplex }> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-upgrade-"));
  const state = fakeState(executeSocket);
  const { chunks, socket } = fakeSocket();
  await handleDevUpgrade({
    ctx: fakeDevContext(root, { status: { state } }),
    head,
    req: {
      headers: { "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" },
      method: "GET",
      url: "/socket",
    } as unknown as IncomingMessage,
    socket,
  });
  return { chunks, socket };
}

describe("dev socket upgrade", () => {
  it("writes accepted headers and cookies before queued frames", async () => {
    const messages: string[] = [];
    const { chunks, socket } = await upgrade(
      async (_request, transport) => {
        transport.onMessage((text) => messages.push(text));
        transport.send("connected");
        return {
          accepted: true,
          headers: { "x-live": "dogfooding" },
          setCookies: ["live=connected; Path=/"],
        };
      },
      Buffer.from([129, 4, ...Buffer.from("head")]),
    );
    const text = Buffer.concat(chunks).toString("utf8");
    expect(text).toContain("101 Switching Protocols");
    expect(text).toContain("x-live: dogfooding");
    expect(text).toContain("set-cookie: live=connected; Path=/");
    expect(text.indexOf("101")).toBeLessThan(text.indexOf("connected"));
    expect(messages).toEqual(["head"]);
    socket.emit("data", Buffer.from([129, 4, ...Buffer.from("next")]));
    expect(messages).toEqual(["head", "next"]);
  });

  it("ends after queued frames when closed while pending", async () => {
    const { chunks, socket } = await upgrade(async (_request, transport) => {
      transport.send("queued");
      transport.close();
      return true;
    });
    expect(Buffer.concat(chunks).toString("utf8")).toContain("queued");
    await new Promise<void>((resolvePromise) => {
      socket.once("finish", resolvePromise);
    });
  });

  it("writes refusals and discards queued frames", async () => {
    let transportRef: Transport | undefined;
    const { chunks, socket } = await upgrade(async (_request, transport) => {
      transportRef = transport;
      transport.send("never");
      transport.close();
      const response = new Response("no", {
        headers: { connection: "keep-alive", "content-length": "999", "x-reason": "origin" },
        status: 403,
        statusText: "Forbidden",
      });
      response.headers.append("set-cookie", "refused=1; Path=/");
      return { response };
    });
    const text = Buffer.concat(chunks).toString("utf8");
    expect(text).toContain("HTTP/1.1 403 Forbidden");
    expect(text).toContain("x-reason: origin");
    expect(text).toContain("set-cookie: refused=1; Path=/");
    expect(text).toContain("content-length: 2");
    expect(text).not.toContain("never");
    expect(text).not.toContain("keep-alive");
    socket.emit("error", new Error("socket boom"));
    transportRef?.send("also never");
    transportRef?.close();
    expect(Buffer.concat(chunks).toString("utf8")).not.toContain("also never");
  });

  it("buffers incoming data until the upgrade is accepted", async () => {
    const messages: string[] = [];
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolvePromise) => {
      release = resolvePromise;
    });
    const root = await mkdtemp(join(tmpdir(), "kamski-dev-upgrade-"));
    const state = fakeState(async (_request, transport) => {
      transport.onMessage((text) => messages.push(text));
      await gate;
      return true;
    });
    const { socket } = fakeSocket();
    const pending = handleDevUpgrade({
      ctx: fakeDevContext(root, { status: { state } }),
      head: Buffer.alloc(0),
      req: {
        headers: { "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" },
        method: "GET",
        url: "/socket",
      } as unknown as IncomingMessage,
      socket,
    });
    socket.emit("data", Buffer.from([129, 4, ...Buffer.from("head")]));
    expect(messages).toEqual([]);
    release?.();
    await pending;
    expect(messages).toEqual(["head"]);
  });
});
