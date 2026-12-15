import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import { createWorker } from "../src/server/cloudflare.ts";
import { requestClientIp } from "@kamski-js/core/internal";
import { fakeEntry } from "./runtime-helpers.ts";
import { startServer } from "../src/server/node.ts";
import { builtAppRoot } from "./built-app.test.ts";

describe("built app socket", () => {
  it("rejects socket upgrades when the entry has no socket handler", async () => {
    const root = await builtAppRoot(undefined, false);
    const server = await startServer(root, { port: 0 });
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${server.port}/api/echo`);
      const code = await new Promise<number>((resolvePromise) => {
        socket.addEventListener("close", (event) => {
          resolvePromise(event.code);
        });
      });
      expect(code).toBe(1008);
    } finally {
      await server.close();
    }
  });
});

describe("trusted client ip header", () => {
  it("attaches the declared header value in the worker and ignores it without the declaration", async () => {
    const seen: (string | undefined)[] = [];
    const entry = fakeEntry({
      executeBackend: async (request: Request): Promise<Response> => {
        seen.push(requestClientIp(request));
        return new Response("ok");
      },
    });
    const trusted = createWorker({
      config: resolveConfig({ trustedClientIpHeader: "cf-connecting-ip" }),
      entry,
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    await trusted.fetch(
      new Request("http://localhost/api/ping", {
        headers: { "cf-connecting-ip": "203.0.113.7" },
      }),
      {},
    );
    await trusted.fetch(
      new Request("http://localhost/api/ping", {
        headers: { "cf-connecting-ip": "spoofed" },
      }),
      {},
    );
    await trusted.fetch(new Request("http://localhost/api/ping"), {});
    const undeclared = createWorker({
      config: resolveConfig(),
      entry,
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    await undeclared.fetch(
      new Request("http://localhost/api/ping", {
        headers: { "cf-connecting-ip": "203.0.113.7" },
      }),
      {},
    );
    expect(seen).toEqual(["203.0.113.7", undefined, undefined, undefined]);
  });

  it("reads the declared header through startServer config", async () => {
    const root = await builtAppRoot("x-forwarded-for"),
      server = await startServer(root, { port: 0 });
    try {
      const ip = await fetch(`http://127.0.0.1:${server.port}/api/ip`, {
        headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" },
      });
      expect(await ip.text()).toBe("203.0.113.7");
      const missing = await fetch(`http://127.0.0.1:${server.port}/api/ip`);
      expect(await missing.text()).toBe("none");
    } finally {
      await server.close();
    }
  });
});
