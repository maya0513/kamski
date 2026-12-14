import { writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { startDevServer } from "../src/dev/dev.ts";
import { copyFixture, until } from "./fixture-helpers.ts";

describe("dev server Vite delegation boundaries", () => {
  it("serves the generated entry under /.kamski/ through Vite", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/.kamski/internal/entry-server.tsx`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("renderRoute");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("does not serve route source files that are outside the delegated prefixes", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/routes/_layout.tsx`);
      expect(res.status).toBe(404);
      expect(await res.text()).toContain("nested not found");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("falls through to normal handling for a missing island module", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/islands/Ghost.tsx`, {
        signal: AbortSignal.timeout(15_000),
      });
      expect(res.status).toBe(404);
      expect(await res.text()).toContain("nested not found");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("only treats /assets/islands/*.js paths as island modules", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/0123456789abcdeFrame.js`);
      expect(res.status).toBe(404);
      expect(await res.text()).toContain("nested not found");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("resolves kamski to the framework source and uses the preact jsx runtime", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const mod = await (await fetch(`http://127.0.0.1:${server.port}/islands/Frame.tsx`)).text();
      expect(mod).toContain("packages/frontend/src/index.ts");
      expect(mod).toContain("preact_jsx-dev-runtime");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("accepts HMR websocket upgrades on the dev port", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const head = await new Promise<string>((resolvePromise, rejectPromise) => {
        const socket = connect(server.port, "127.0.0.1", () => {
          socket.write(
            "GET / HTTP/1.1\r\n" +
              "Host: 127.0.0.1\r\n" +
              "Upgrade: websocket\r\n" +
              "Connection: Upgrade\r\n" +
              "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
              "Sec-WebSocket-Version: 13\r\n" +
              "Sec-WebSocket-Protocol: vite-hmr\r\n\r\n",
          );
        });
        let received = "";
        socket.on("data", (chunk) => {
          received += chunk.toString();
          if (received.includes("\r\n\r\n")) {
            socket.destroy();
            resolvePromise(received.split("\r\n")[0] ?? "");
          }
        });
        socket.on("error", rejectPromise);
        setTimeout(() => {
          socket.destroy();
          rejectPromise(new Error("no upgrade response"));
        }, 10_000);
      });
      expect(head).toContain("101");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("broadcasts a reload when a page file is added", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    const base = `http://127.0.0.1:${server.port}`;
    const controller = new AbortController();
    try {
      const sse = await fetch(`${base}/__kamski/reload`, { signal: controller.signal });
      if (sse.body === null) {
        throw new Error("SSE body missing");
      }
      const reader = sse.body.getReader();
      const decoder = new TextDecoder();
      let received = "";
      const reading = (async () => {
        const step = async (): Promise<void> => {
          const { done, value } = await reader.read();
          if (done) {
            return;
          }
          received += decoder.decode(value);
          await step();
        };
        await step();
      })();
      await writeFile(
        join(app, "routes", "added.tsx"),
        "export default function Added() {\n  return <main>added page</main>;\n}\n",
      );
      const notified = await until(() => received.includes("data: reload"), 30_000);
      expect(notified).toBe(true);
      const res = await fetch(`${base}/added`);
      expect(await res.text()).toContain("added page");
      controller.abort();
      await reading.catch(() => {});
    } finally {
      controller.abort();
      await server.close();
    }
  }, 90_000);
});
