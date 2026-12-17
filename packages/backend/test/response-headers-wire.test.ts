import { request as httpRequest } from "node:http";
import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { listen } from "@kamski-js/core/node";
import {
  defineEndpoint,
  dispatchSocket,
  routeEntries,
  socket,
  withResponse,
} from "../src/index.ts";
import { dispatchSocketUpgrade } from "../src/endpoints/socket-dispatch.ts";

const messages = socket({ receive: v.string(), send: v.string() });

describe("socket upgrade headers on the wire", () => {
  it("passes the headers to the Workers 101 response", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: messages,
        path: "/socket",
        responseHeaders: { "x-trace": { required: true } },
      },
      () => withResponse(undefined, { headers: { "x-trace": "t1" }, setCookie: "seen=1" }),
    );
    const globals = globalThis as Record<string, unknown>;
    const previousPair = globals.WebSocketPair;
    const previousResponse = globals.Response;
    const closes: [number | undefined, string | undefined][] = [];
    const serverSocket = {
      accept: () => undefined,
      addEventListener: () => undefined,
      close: (code?: number, reason?: string) => {
        closes.push([code, reason]);
      },
      send: () => undefined,
    };
    globals.WebSocketPair = function WebSocketPair() {
      return { 0: serverSocket, 1: serverSocket };
    };
    let captured: { headers?: Headers; status?: number } | undefined;
    function CapturingResponse(body?: BodyInit | null, init?: ResponseInit): Response {
      if (init?.status === 101) {
        captured = init as { headers?: Headers; status?: number };
        throw new Error("captured");
      }
      const PreviousResponse = previousResponse as typeof Response;
      return new PreviousResponse(body, init);
    }
    Object.setPrototypeOf(CapturingResponse, previousResponse as typeof Response);
    Object.setPrototypeOf(
      CapturingResponse.prototype,
      (previousResponse as typeof Response).prototype,
    );
    globals.Response = CapturingResponse;
    try {
      const response = await dispatchSocketUpgrade(
        routeEntries([endpoint]),
        new Request("http://localhost/socket", { headers: { upgrade: "websocket" } }),
        { ctx: {} },
      );
      expect(response?.status).toBe(426);
      expect(captured?.headers?.get("x-trace")).toBe("t1");
      expect(captured?.headers?.getSetCookie()).toEqual(["seen=1"]);
      const failing = defineEndpoint(
        { auth: "public", method: "GET", output: messages, path: "/failing" },
        () => {
          throw new Error("handler boom");
        },
      );
      const refused = await dispatchSocketUpgrade(
        routeEntries([failing]),
        new Request("http://localhost/failing", { headers: { upgrade: "websocket" } }),
        { ctx: {} },
      );
      expect(refused?.status).toBe(500);
      expect(closes).toEqual([
        [1011, "upgrade unsupported"],
        [1011, "internal error"],
      ]);
    } finally {
      globals.WebSocketPair = previousPair;
      globals.Response = previousResponse;
    }
  });
});

describe("socket upgrade headers on Node", () => {
  it("writes the headers on the Node 101 and refuses a missing required header", async () => {
    const echo = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: messages,
        path: "/socket",
        responseHeaders: { "x-trace": { required: true } },
      },
      (_input, _ctx, _resolved, socket) => {
        socket.send("connected");
        socket.onMessage((message) => {
          socket.send(`echo:${message}`);
        });
        return withResponse(undefined, { headers: { "x-trace": "t1" }, setCookie: "seen=1" });
      },
    );
    const missing = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: messages,
        path: "/missing",
        responseHeaders: { "x-trace": { required: true } },
      },
      () => {},
    );
    const routes = routeEntries([echo, missing]);
    const server = await listen(async () => new Response("ok"), {
      onUpgrade: async (request, transport) =>
        dispatchSocket(routes, request, { ctx: {}, transport }),
      port: 0,
    });
    try {
      const upgraded = await new Promise<{
        headers: Record<string, string | string[] | undefined>;
        status: number;
      }>((resolvePromise, rejectPromise) => {
        const req = httpRequest(
          {
            headers: {
              connection: "Upgrade",
              "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
              "sec-websocket-version": "13",
              upgrade: "websocket",
            },
            host: "127.0.0.1",
            path: "/socket",
            port: server.port,
          },
          (res) => {
            resolvePromise({ headers: res.headers, status: res.statusCode ?? 0 });
          },
        );
        req.on("upgrade", (res, socket) => {
          resolvePromise({ headers: res.headers, status: res.statusCode ?? 0 });
          socket.write(Buffer.from([136, 128, 0, 0, 0, 0]));
          socket.end();
        });
        req.on("error", rejectPromise);
        req.end();
      });
      expect(upgraded.status).toBe(101);
      expect(upgraded.headers["x-trace"]).toBe("t1");
      expect(upgraded.headers["set-cookie"]).toEqual(["seen=1"]);
      const refused = await new Promise<{ body: string; status: number }>((resolvePromise) => {
        const req = httpRequest(
          {
            headers: {
              connection: "Upgrade",
              "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
              "sec-websocket-version": "13",
              upgrade: "websocket",
            },
            host: "127.0.0.1",
            path: "/missing",
            port: server.port,
          },
          (res) => {
            let body = "";
            res.on("data", (chunk: Buffer) => {
              body += chunk.toString();
            });
            res.on("end", () => {
              resolvePromise({ body, status: res.statusCode ?? 0 });
            });
          },
        );
        req.on("upgrade", (_res, socket) => {
          socket.destroy();
          resolvePromise({ body: "", status: 101 });
        });
        req.end();
      });
      expect(refused.status).toBe(500);
      expect(JSON.parse(refused.body)).toEqual({ error: "response_validation_failed" });
    } finally {
      await server.close();
    }
  });
});
