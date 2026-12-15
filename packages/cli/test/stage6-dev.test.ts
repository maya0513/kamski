import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { startDevServer } from "../src/dev/dev.ts";
import { copyFixture } from "./fixture-helpers.ts";

describe("dev socket and pwa", () => {
  it("serves pwa files and accepts socket upgrades in dev", async () => {
    const app = await copyFixture("mini-stream");
    await writeFile(
      join(app, "kamski.config.ts"),
      `import { defineConfig } from "@kamski-js/frontend";
export default defineConfig({
  pwa: {
    backgroundColor: "#ffffff",
    icons: [{ sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
    name: "Mini",
    themeColor: "#111111",
  },
  title: "mini-stream",
});
`,
    );
    await writeFile(
      join(app, "endpoints", "echo.ts"),
      `import { defineEndpoint, socket } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: socket({ receive: v.string(), send: v.string() }),
    path: "/api/echo",
  },
  (_input, _ctx, _resolved, socket) => {
    socket.onMessage((message) => {
      socket.send(\`echo:\${message}\`);
    });
  },
);
`,
    );
    await writeFile(
      join(app, "endpoints", "boom.ts"),
      `import { defineEndpoint, defineRequirement, socket } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
const guard = defineRequirement("guard", async () => {
  throw new Error("guard boom");
});
export default defineEndpoint(
  {
    auth: { requires: [guard] },
    method: "GET",
    output: socket({ receive: v.string(), send: v.string() }),
    path: "/api/boom",
  },
  () => {},
);
`,
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const manifest = await fetch(`${base}/manifest.webmanifest`);
      expect(manifest.status).toBe(200);
      expect(await manifest.text()).toContain('"name": "Mini"');
      const worker = await fetch(`${base}/sw.js`);
      expect(await worker.text()).toContain("caches.delete");
      const register = await fetch(`${base}/kamski-sw-register.js`);
      expect(await register.text()).toContain('register("/sw.js")');
      const socketClient = new WebSocket(`ws://127.0.0.1:${server.port}/api/echo`);
      const echoed = new Promise<string>((resolvePromise) => {
        socketClient.addEventListener("message", (event) => {
          resolvePromise(String(event.data));
        });
      });
      await new Promise<void>((resolvePromise) => {
        socketClient.addEventListener("open", () => {
          resolvePromise();
        });
      });
      socketClient.send(JSON.stringify("hi"));
      await expect(echoed).resolves.toBe(JSON.stringify("echo:hi"));
      socketClient.close();
      const rejected = new WebSocket(`ws://127.0.0.1:${server.port}/api/nope`);
      const code = await new Promise<number>((resolvePromise) => {
        rejected.addEventListener("close", (event) => {
          resolvePromise(event.code);
        });
      });
      expect(code).toBe(1006);
      const booming = new WebSocket(`ws://127.0.0.1:${server.port}/api/boom`);
      const boomCode = await new Promise<number>((resolvePromise) => {
        booming.addEventListener("close", (event) => {
          resolvePromise(event.code);
        });
      });
      expect(boomCode).toBe(1006);
      const { request: httpRequest } = await import("node:http");
      await new Promise<void>((resolvePromise) => {
        const req = httpRequest(
          {
            headers: { connection: "Upgrade", upgrade: "websocket" },
            host: "127.0.0.1",
            path: "/api/echo",
            port: server.port,
          },
          () => {
            resolvePromise();
          },
        );
        req.on("error", () => {
          resolvePromise();
        });
        req.on("upgrade", () => {
          resolvePromise();
        });
        req.end();
        setTimeout(resolvePromise, 500);
      });
    } finally {
      await server.close();
    }
  }, 60_000);
});

import { handleDevUpgrade } from "../src/dev/dev-upgrade.ts";

describe("dev upgrade handler", () => {
  it("rejects without state or a socket handler and skips vite hmr", async () => {
    const written: (string | Buffer)[] = [];
    const socket = {
      destroy: () => undefined,
      end: () => undefined,
      on: () => undefined,
      write: (data: string | Buffer) => {
        written.push(data);
        return true;
      },
    };
    const req = {
      headers: { "sec-websocket-key": "key" },
      method: "GET",
      url: "/api/echo",
    };
    await handleDevUpgrade({
      ctx: { status: { error: "broken" } } as never,
      head: Buffer.alloc(0),
      req: req as never,
      socket: socket as never,
    });
    await handleDevUpgrade({
      ctx: { status: { state: { module: {} } } } as never,
      head: Buffer.alloc(0),
      req: req as never,
      socket: socket as never,
    });
    await handleDevUpgrade({
      ctx: { status: { error: "broken" } } as never,
      head: Buffer.alloc(0),
      req: {
        headers: { "sec-websocket-protocol": "vite-hmr" },
        method: "GET",
        url: "/",
      } as never,
      socket: socket as never,
    });
    expect(written.length).toBeGreaterThan(0);
  });
});
