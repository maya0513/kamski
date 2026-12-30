import { mkdtemp } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { requestClientIp } from "@kamski-js/core/internal";
import { toRequest } from "./dev/dev-http-helpers.ts";
import { handleDevUpgrade } from "./dev/dev-upgrade.ts";
import { fakeDevContext, fakeModule } from "./dev.test-helpers.ts";

interface Transport {
  close(): void;
  onClose(handler: () => void): void;
  onMessage(handler: (text: string) => void): void;
  send(text: string): void;
}

function fakeState(
  executeSocket: (request: Request, transport: Transport) => Promise<unknown>,
  trustedClientIpHeader?: string,
) {
  const module = fakeModule({ executeSocket } as never);
  return {
    buildModule: module,
    config: resolveConfig({ trustedClientIpHeader }),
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

function xorByte(left: number, right: number): number {
  let result = 0;
  let place = 1;
  for (let bit = 0; bit < 8; bit += 1) {
    if (Math.floor(left / place) % 2 !== Math.floor(right / place) % 2) {
      result += place;
    }
    place *= 2;
  }
  return result;
}

function maskedFrame(text: string): Buffer {
  const mask = [1, 2, 3, 4];
  const payload = Buffer.from(text);
  for (const [index, byte] of payload.entries()) {
    payload[index] = xorByte(byte, mask[index % 4] ?? 0);
  }
  return Buffer.concat([Buffer.from([129, 128 + payload.length]), Buffer.from(mask), payload]);
}

async function upgrade(
  executeSocket: (request: Request, transport: Transport) => Promise<unknown>,
  head: Buffer = Buffer.alloc(0),
  options: {
    headers?: Record<string, string>;
    remoteAddress?: string;
    trustedClientIpHeader?: string;
  } = {},
): Promise<{ chunks: Buffer[]; socket: Duplex }> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-upgrade-"));
  const state = fakeState(executeSocket, options.trustedClientIpHeader);
  const { chunks, socket } = fakeSocket();
  await handleDevUpgrade({
    ctx: fakeDevContext(root, {
      config: resolveConfig({ trustedClientIpHeader: options.trustedClientIpHeader }),
      status: { state },
    }),
    head,
    req: {
      headers: { "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", ...options.headers },
      method: "GET",
      socket: options.remoteAddress === undefined ? {} : { remoteAddress: options.remoteAddress },
      url: "/socket",
    } as unknown as IncomingMessage,
    socket,
  });
  return { chunks, socket };
}

describe("dev socket upgrade", () => {
  it("writes accepted headers and cookies before queued frames", async () => {
    const messages: string[] = [];
    const { chunks, socket } = await upgrade(async (_request, transport) => {
      transport.onMessage((text) => messages.push(text));
      transport.send("connected");
      return {
        accepted: true,
        headers: { "x-live": "dogfooding" },
        setCookies: ["live=connected; Path=/"],
      };
    }, maskedFrame("head"));
    const text = Buffer.concat(chunks).toString("utf8");
    expect(text).toContain("101 Switching Protocols");
    expect(text).toContain("x-live: dogfooding");
    expect(text).toContain("Set-Cookie: live=connected; Path=/");
    expect(text.indexOf("101")).toBeLessThan(text.indexOf("connected"));
    expect(messages).toEqual(["head"]);
    socket.emit("data", maskedFrame("next"));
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
    expect(text).toContain("Set-Cookie: refused=1; Path=/");
    expect(text).toContain("Content-Length: 2");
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
    socket.emit("data", maskedFrame("head"));
    expect(messages).toEqual([]);
    release?.();
    await pending;
    expect(messages).toEqual(["head"]);
  });
});

describe("dev socket upgrade client ip", () => {
  it("attaches the peer client ip and prefers the declared trusted header", async () => {
    const seen: (string | undefined)[] = [];
    const executeSocket = async (request: Request): Promise<boolean> => {
      seen.push(requestClientIp(request));
      return true;
    };
    await upgrade(executeSocket, Buffer.alloc(0), { remoteAddress: "127.0.0.1" });
    await upgrade(executeSocket, Buffer.alloc(0), {
      headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" },
      remoteAddress: "127.0.0.1",
      trustedClientIpHeader: "x-forwarded-for",
    });
    expect(seen).toEqual(["127.0.0.1", "203.0.113.7"]);
  });

  it("attaches the same client ip to dev http requests", async () => {
    const base = {
      headers: { "x-forwarded-for": "203.0.113.7" },
      method: "GET",
      socket: { remoteAddress: "127.0.0.1" },
      url: "/api/ping",
    } as unknown as IncomingMessage;
    expect(requestClientIp(await toRequest(base, "x-forwarded-for"))).toBe("203.0.113.7");
    expect(requestClientIp(await toRequest(base))).toBe("127.0.0.1");
    const unknown = {
      headers: {},
      method: "GET",
      socket: {},
      url: "/api/ping",
    } as unknown as IncomingMessage;
    expect(requestClientIp(await toRequest(unknown))).toBeUndefined();
  });

  it("answers a declined upgrade with 426 and destroys the socket when the handler throws", async () => {
    const declined = await upgrade(async () => false);
    expect(Buffer.concat(declined.chunks).toString("utf8")).toContain("426");
    let destroyed = false;
    const root = await mkdtemp(join(tmpdir(), "kamski-dev-upgrade-"));
    const state = fakeState(async () => {
      throw new Error("socket boom");
    });
    const { socket } = fakeSocket();
    const destroy = socket.destroy.bind(socket);
    socket.destroy = (error?: Error) => {
      destroyed = true;
      return destroy(error);
    };
    await handleDevUpgrade({
      ctx: fakeDevContext(root, { status: { state } }),
      head: Buffer.alloc(0),
      req: {
        headers: { "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" },
        method: "GET",
        socket: {},
        url: "/socket",
      } as unknown as IncomingMessage,
      socket,
    });
    expect(destroyed).toBe(true);
  });
});
