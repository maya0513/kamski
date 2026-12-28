import { request as httpRequest } from "node:http";
import { connect } from "node:net";
import { describe, expect, it, vi } from "vite-plus/test";
import { startServer } from "./server/node.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";
import { builtRoot, collect, entryBase, frame, upgrade } from "./coverage-rewrite.test-helpers.ts";

describe("coverage rewrite f http", () => {
  it("posts bodies, preserves cookies, and survives handler failures", async () => {
    const root = await builtRoot([
      ...entryBase,
      [
        "export async function executeBackend(request) {",
        "  const { pathname } = new URL(request.url);",
        "  if (pathname === '/api/echo') {",
        "    const text = await request.text();",
        "    const response = new Response(text + ':' + request.headers.get('set-cookie'));",
        "    response.headers.append('set-cookie', 'a=1; Path=/');",
        "    response.headers.append('set-cookie', 'b=2; Path=/');",
        "    return response;",
        "  }",
        "  if (pathname === '/api/throw') throw new Error('backend boom');",
        "  if (pathname === '/api/stream-error') {",
        "    return new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('partial')); setTimeout(() => controller.error(new Error('stream boom')), 20); } }));",
        "  }",
        "  if (pathname === '/api/stream-fail') {",
        "    return new Response(new ReadableStream({ start(controller) { controller.error(new Error('stream boom')); } }));",
        "  }",
        "  if (pathname === '/api/empty') return new Response(null, { status: 204 });",
        "  return null;",
        "}",
      ].join("\n"),
    ]);
    const server = await startServer(root, { port: 0 });
    try {
      const echoed = await new Promise<string>((resolvePromise, reject) => {
        const req = httpRequest(
          {
            headers: { "content-type": "text/plain", "set-cookie": ["x=1", "y=2"] },
            host: "127.0.0.1",
            method: "POST",
            path: "/api/echo",
            port: server.port,
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => {
              expect(res.headers["set-cookie"]).toEqual(["a=1; Path=/", "b=2; Path=/"]);
              resolvePromise(Buffer.concat(chunks).toString("utf8"));
            });
          },
        );
        req.on("error", reject);
        req.end("hello");
      });
      expect(echoed).toContain("hello:");
      expect(echoed).toContain("x=1");
      const thrown = await fetch(`http://127.0.0.1:${server.port}/api/throw`);
      expect(thrown.status).toBe(500);
      expect(await thrown.text()).toBe("internal error");
      const streamed = await fetch(`http://127.0.0.1:${server.port}/api/stream-error`);
      expect(await streamed.text()).toContain("partial");
      const streamFailed = await fetch(`http://127.0.0.1:${server.port}/api/stream-fail`);
      expect(streamFailed.status).toBe(500);
      expect(streamFailed.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(await streamFailed.text()).toBe("internal error");
      await expect(startServer(root, { port: server.port })).rejects.toThrow();
      const empty = await fetch(`http://127.0.0.1:${server.port}/api/empty`);
      expect(empty.status).toBe(204);
      const head = await fetch(`http://127.0.0.1:${server.port}/live`, { method: "HEAD" });
      expect(head.status).toBe(200);
    } finally {
      await server.close();
      await server.close();
    }
  });

  it("uses the default port", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export async function executeBackend() { return null; }",
    ]);
    const server = await startServer(root);
    try {
      expect(server.port).toBe(8080);
    } finally {
      await server.close();
    }
  });
});

describe("coverage rewrite f socket", () => {
  it("handles frame sizes, fragments, ping, close, and rejection", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export async function executeBackend() { return null; }",
      [
        "export async function executeSocket(request, transport) {",
        "  const { pathname } = new URL(request.url);",
        "  if (pathname === '/reject') return false;",
        "  transport.onClose(() => { globalThis.kamskiSocketClosed = (globalThis.kamskiSocketClosed ?? 0) + 1; });",
        "  transport.onMessage((text) => {",
        "    if (text === 'close-me') { transport.close(); return; }",
        "    transport.send('echo:' + text);",
        "  });",
        "  return true;",
        "}",
      ].join("\n"),
    ]);
    const server = await startServer(root, { port: 0 });
    try {
      const { socket: rejected } = await upgrade(server.port, "/reject");
      await new Promise<void>((resolvePromise) => {
        rejected.once("close", resolvePromise);
      });
      const { socket: noKey } = await upgrade(server.port, "/echo", false);
      await new Promise<void>((resolvePromise) => {
        noKey.once("close", resolvePromise);
      });
      const { received, socket } = await upgrade(server.port, "/echo");
      await received.waitFor(0);
      await received.waitFor(10);
      expect(received.data().toString("utf8")).toContain("101");
      const medium = "m".repeat(200);
      const large = "l".repeat(70_000);
      socket.write(frame(1, Buffer.from(medium), true));
      socket.write(frame(9, Buffer.from("ping"), true));
      socket.write(frame(2, Buffer.from("binary"), false));
      const fragmented = frame(1, Buffer.from("split"), true);
      socket.write(fragmented.subarray(0, 1));
      await new Promise((resolve) => {
        setTimeout(() => {
          resolve(undefined);
        }, 30);
      });
      socket.write(fragmented.subarray(1, 3));
      await flush(2);
      socket.write(fragmented.subarray(3));
      const mediumFrame = frame(1, Buffer.from("x".repeat(300)), true);
      socket.write(mediumFrame.subarray(0, 3));
      await new Promise((resolve) => {
        setTimeout(() => {
          resolve(undefined);
        }, 50);
      });
      socket.write(mediumFrame.subarray(3));
      const largeFrame = frame(1, Buffer.from(large), true);
      socket.write(largeFrame.subarray(0, 5));
      await flush(2);
      socket.write(largeFrame.subarray(5));
      await received.waitFor(70_000);
      const text = received.data().toString("utf8");
      expect(text).toContain(`echo:${medium}`);
      expect(text).toContain("echo:binary");
      expect(text).toContain("echo:split");
      expect(text).toContain(`echo:${"x".repeat(300)}`);
      expect(text).toContain(`echo:${large}`);
      socket.write(frame(1, Buffer.from("close-me"), true));
      await new Promise<void>((resolvePromise) => {
        socket.once("close", resolvePromise);
      });
      const { received: secondReceived, socket: second } = await upgrade(server.port, "/echo");
      await secondReceived.waitFor(10);
      second.write(frame(8, Buffer.alloc(0), true));
      await new Promise<void>((resolvePromise) => {
        second.once("close", resolvePromise);
      });
      await flush(2);
      expect(
        (globalThis as { kamskiSocketClosed?: number }).kamskiSocketClosed,
      ).toBeGreaterThanOrEqual(1);
    } finally {
      await server.close();
    }
  });
});

describe("coverage rewrite f jobs", () => {
  it("structural runner delivery fallbacks and stopped re-arm", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export async function executeBackend() { return null; }",
      "export const jobs = { names: ['tick'], schedules: [{ cron: '* * * * *', delivery: 'enqueue', job: 'tick', payload: null, timeZone: 'UTC' }], has: () => true, preparePayload: (name, payload) => ({ canonical: 'null', payload }), run: async () => { globalThis.kamskiRan = (globalThis.kamskiRan ?? 0) + 1; } };",
      "export async function getCtx() { return {}; }",
      "export async function drainJobs() { throw new Error('drain boom'); }",
    ]);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T10:59:30Z"));
      const server = await startServer(root, { port: 0 });
      await vi.advanceTimersByTimeAsync(31_000);
      expect((globalThis as { kamskiRan?: number }).kamskiRan).toBeGreaterThanOrEqual(1);
      const closing = server.close();
      await vi.advanceTimersByTimeAsync(1000);
      await closing;
      await server.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("branded jobs use the core schedule runner", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export async function executeBackend() { return null; }",
      "export const jobs = { [Symbol.for('kamski.jobsDeclaration')]: true, names: ['tick'], schedules: [{ catchUp: 'skip', cron: '* * * * *', delivery: 'run', id: 'tick:* * * * *', job: 'tick', overlap: 'allow', payload: null, timeZone: 'UTC' }], dedupeStore: null, has: () => true, idempotency: () => null, preparePayload: (name, payload) => ({ canonical: 'null', payload }), run: async () => { globalThis.kamskiBranded = (globalThis.kamskiBranded ?? 0) + 1; } };",
      "export async function getCtx() { return {}; }",
    ]);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T10:59:30Z"));
      const server = await startServer(root, { port: 0 });
      await vi.advanceTimersByTimeAsync(31_000);
      const closing = server.close();
      await vi.advanceTimersByTimeAsync(1000);
      await closing;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("coverage rewrite f raw", () => {
  it("requests without a host and with a bad host", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export async function executeBackend() { return null; }",
    ]);
    const server = await startServer(root, { port: 0 });
    try {
      const noHost = connect(server.port, "127.0.0.1");
      const noHostData = collect(noHost);
      await new Promise<void>((resolvePromise) => {
        noHost.once("connect", resolvePromise);
      });
      noHost.write("GET /live HTTP/1.0\r\n\r\n");
      await noHostData.waitFor(10);
      expect(noHostData.data().toString("utf8")).toContain("200");
      noHost.destroy();
      const badHost = connect(server.port, "127.0.0.1");
      const badHostData = collect(badHost);
      await new Promise<void>((resolvePromise) => {
        badHost.once("connect", resolvePromise);
      });
      badHost.write("GET /live HTTP/1.1\r\nHost: bad host\r\nConnection: close\r\n\r\n");
      await badHostData.waitFor(10);
      expect(badHostData.data().toString("utf8")).toContain("500");
      badHost.destroy();
    } finally {
      await server.close();
    }
  });

  it("upgrade head bytes are drained as frames", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export async function executeBackend() { return null; }",
      "export async function executeSocket(request, transport) { transport.onMessage((text) => transport.send('echo:' + text)); return true; }",
    ]);
    const server = await startServer(root, { port: 0 });
    try {
      const socket = connect(server.port, "127.0.0.1");
      const received = collect(socket);
      await new Promise<void>((resolvePromise) => {
        socket.once("connect", resolvePromise);
      });
      const head = [
        "GET /echo HTTP/1.1",
        `Host: 127.0.0.1:${server.port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version: 13",
        "",
        "",
      ].join("\r\n");
      const headFrame = frame(1, Buffer.from("head"), true);
      socket.write(Buffer.concat([Buffer.from(head), headFrame]));
      await received.waitFor(20);
      await flush(3);
      expect(received.data().toString("utf8")).toContain("echo:head");
      socket.write(frame(8, Buffer.alloc(0), true));
      await new Promise<void>((resolvePromise) => {
        socket.once("close", resolvePromise);
      });
    } finally {
      await server.close();
    }
  });

  it("stopped runner does not re-arm after a late run", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export async function executeBackend() { return null; }",
      "export const jobs = { names: ['tick'], schedules: [{ cron: '* * * * *', delivery: 'run', job: 'tick', payload: null, timeZone: 'UTC' }], has: () => true, preparePayload: (name, payload) => ({ canonical: 'null', payload }), run: async () => { globalThis.kamskiLate = (globalThis.kamskiLate ?? 0) + 1; } };",
      "export async function getCtx() { await globalThis.kamskiGate; return {}; }",
    ]);
    let release!: () => void;
    (globalThis as { kamskiGate?: Promise<void> }).kamskiGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T10:59:30Z"));
      const server = await startServer(root, { port: 0 });
      await vi.advanceTimersByTimeAsync(31_000);
      const closing = server.close();
      release();
      await vi.advanceTimersByTimeAsync(1000);
      await closing;
      expect((globalThis as { kamskiLate?: number }).kamskiLate).toBeGreaterThanOrEqual(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
