import { describe, expect, it } from "vite-plus/test";
import { startServer } from "./server/node.ts";
import { builtRoot, entryBase, frame, upgrade } from "./coverage-rewrite.test-helpers.ts";

const socketEntry = [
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
    "  if (pathname === '/decline') return false;",
    "  if (pathname === '/boom') throw new Error('socket boom');",
    "  const registry = globalThis[Symbol.for('kamski.clientIp')];",
    "  transport.send('ip:' + (registry?.get(request) ?? 'none'));",
    "  transport.send('connected');",
    "  return { accepted: true, headers: { 'x-live': 'dogfooding' }, setCookies: ['live=connected; Path=/'] };",
    "}",
  ].join("\n"),
];

describe("node server socket upgrade", () => {
  it("carries accepted headers, cookies, and the peer client ip through the upgrade", async () => {
    const server = await startServer(await builtRoot(socketEntry), { port: 0 });
    try {
      const accepted = await upgrade(server.port, "/echo");
      await accepted.received.waitFor(60);
      const text = accepted.received.data().toString("utf8");
      expect(text).toContain("101");
      expect(text).toContain("x-live: dogfooding");
      expect(text).toContain("Set-Cookie: live=connected; Path=/");
      expect(text).toContain("ip:127.0.0.1");
      expect(text.indexOf("101")).toBeLessThan(text.indexOf("connected"));
      accepted.socket.write(frame(8, Buffer.alloc(0), true));
      await new Promise<void>((resolvePromise) => {
        accepted.socket.once("close", resolvePromise);
      });
    } finally {
      await server.close();
    }
  });

  it("reads the client ip from the declared trusted header on upgrade", async () => {
    const server = await startServer(await builtRoot(socketEntry, "x-forwarded-for"), {
      port: 0,
    });
    try {
      const accepted = await upgrade(server.port, "/echo", {
        headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" },
      });
      await accepted.received.waitFor(60);
      expect(accepted.received.data().toString("utf8")).toContain("ip:203.0.113.7");
      accepted.socket.write(frame(8, Buffer.alloc(0), true));
      await new Promise<void>((resolvePromise) => {
        accepted.socket.once("close", resolvePromise);
      });
    } finally {
      await server.close();
    }
  });

  it("writes a refusal response and answers a declined upgrade with 426", async () => {
    const server = await startServer(await builtRoot(socketEntry), { port: 0 });
    try {
      const refused = await upgrade(server.port, "/refuse");
      await refused.received.waitFor(20);
      const refusedText = refused.received.data().toString("utf8");
      expect(refusedText).toContain("403");
      expect(refusedText).toContain("Set-Cookie: refused=1; Path=/");
      expect(refusedText).not.toContain("never");
      await new Promise<void>((resolvePromise) => {
        refused.socket.once("close", resolvePromise);
      });
      const declined = await upgrade(server.port, "/decline");
      await declined.received.waitFor(20);
      expect(declined.received.data().toString("utf8")).toContain("426");
      await new Promise<void>((resolvePromise) => {
        declined.socket.once("close", resolvePromise);
      });
    } finally {
      await server.close();
    }
  });

  it("destroys the socket when the socket handler throws", async () => {
    const server = await startServer(await builtRoot(socketEntry), { port: 0 });
    try {
      const boom = await upgrade(server.port, "/boom");
      await new Promise<void>((resolvePromise) => {
        boom.socket.once("close", resolvePromise);
      });
      expect(boom.received.data().toString("utf8")).not.toContain("101");
    } finally {
      await server.close();
    }
  });
});
