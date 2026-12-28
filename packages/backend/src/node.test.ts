import { request as httpRequest, type IncomingMessage } from "node:http";
import { connect } from "node:net";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { buildRouteTable } from "./build/discovery.ts";
import { createMemoryCtx } from "../../../scripts/test-helpers/memory-ctx.ts";
import { createSseStream, type SseStream } from "./index.ts";
import { createDispatcher, type RouteEntry } from "./endpoints/dispatch.ts";
import { toFetchRequest } from "@kamski-js/core/node";
import { listen, type BackendServer } from "./server/node.ts";

const here = dirname(fileURLToPath(import.meta.url)),
  fixtureDir = join(here, "fixtures", "example-app"),
  generatedDir = join(fixtureDir, ".generated");

describe("example app over real HTTP", () => {
  let server: BackendServer;
  let base: string;

  beforeAll(async () => {
    const outFile = join(generatedDir, "routes.gen.ts");
    await buildRouteTable({ endpointsDir: join(fixtureDir, "endpoints"), outFile });
    const table = (await import(pathToFileURL(outFile).href)) as { routes: RouteEntry[] };
    server = await listen(createDispatcher(table.routes, createMemoryCtx()), { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  });

  afterAll(async () => {
    await server.close();
    await rm(generatedDir, { force: true, recursive: true });
  });

  it("serves the public health endpoint", async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    await expect(res.json()).resolves.toEqual({ status: "ok" });
  });

  it("runs the create -> authorized get flow, with auth required by default", async () => {
    const created = await fetch(`${base}/users`, {
      body: JSON.stringify({ age: 20, name: "aya" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect(created.status).toBe(200);
    await expect(created.json()).resolves.toEqual({ age: 20, id: "1", name: "aya" });

    const unauthenticated = await fetch(`${base}/users/1`);
    expect(unauthenticated.status).toBe(401);
    await expect(unauthenticated.json()).resolves.toEqual({ error: "unauthorized" });

    const authorized = await fetch(`${base}/users/1`, { headers: { "x-demo-user": "rin" } });
    expect(authorized.status).toBe(200);
    await expect(authorized.json()).resolves.toEqual({
      age: 20,
      id: "1",
      name: "aya",
      requestedBy: "rin",
    });

    const missing = await fetch(`${base}/users/999`, { headers: { "x-demo-user": "rin" } });
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toEqual({ error: "user_not_found" });
  });

  it("rejects invalid input with the fixed 400 shape", async () => {
    const res = await fetch(`${base}/users`, {
      body: JSON.stringify({ age: -1, name: "" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; issues: { path: (string | number)[] }[] };
    expect(body.error).toBe("validation_failed");
    expect(body.issues.map((issue) => issue.path)).toEqual([
      ["body", "age"],
      ["body", "name"],
    ]);
  });

  it("echoes with the optional repeat, and 404s unknown paths", async () => {
    const echo = await fetch(`${base}/echo`, {
      body: JSON.stringify({ message: "hi", repeat: 3 }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    await expect(echo.json()).resolves.toEqual({ length: 6, message: "hihihi" });
    const missing = await fetch(`${base}/nope`);
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toEqual({ error: "not_found" });
  });

  it("answers HEAD without a body", async () => {
    const res = await fetch(`${base}/health`, { method: "HEAD" });
    expect(res.status).toBe(404);
    await expect(res.text()).resolves.toBe("");
  });
});

describe("listen edge cases", () => {
  const servers: BackendServer[] = [];

  afterAll(async () => {
    await Promise.all(servers.map(async (server) => server.close()));
  });

  it("joins repeated headers and covers request bodies", async () => {
    const server = await listen(
      async (request) =>
        Response.json({
          method: request.method,
          sc: request.headers.get("set-cookie"),
          text: await request.text(),
        }),
      { port: 0 },
    );
    servers.push(server);
    const result = await new Promise<{ body: string; status: number }>(
      (resolvePromise, rejectPromise) => {
        const req = httpRequest(
          {
            headers: { "content-type": "text/plain", "set-cookie": ["x=1", "y=2"] },
            host: "127.0.0.1",
            method: "POST",
            path: "/submit",
            port: server.port,
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => {
              resolvePromise({
                body: Buffer.concat(chunks).toString("utf8"),
                status: res.statusCode ?? 0,
              });
            });
          },
        );
        req.on("error", rejectPromise);
        req.end("hello");
      },
    );
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ method: "POST", sc: "x=1, y=2", text: "hello" });
  });

  it("writes each set-cookie as its own response header", async () => {
    const server = await listen(
      async () => {
        const headers = new Headers({ "content-type": "text/plain" });
        headers.append("set-cookie", "first=1; Path=/; HttpOnly");
        headers.append("set-cookie", "second=2; Path=/");
        return new Response("ok", { headers });
      },
      { port: 0 },
    );
    servers.push(server);
    const res = await fetch(`http://127.0.0.1:${server.port}/cookies`);
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toEqual(["first=1; Path=/; HttpOnly", "second=2; Path=/"]);
  });

  it("turns handler failures, including non-Error throws, into plain 500 responses", async () => {
    const nonError: unknown = "string-boom",
      server = await listen(
        async (request): Promise<Response> => {
          if (new URL(request.url).pathname === "/error") {
            throw new Error("boom");
          }
          throw nonError;
        },
        { port: 0 },
      );
    servers.push(server);
    const fromError = await fetch(`http://127.0.0.1:${server.port}/error`);
    expect(fromError.status).toBe(500);
    expect(fromError.headers.get("content-type")).toContain("text/plain");
    await expect(fromError.text()).resolves.toBe("internal error");
    const fromString = await fetch(`http://127.0.0.1:${server.port}/other`);
    expect(fromString.status).toBe(500);
    await expect(fromString.text()).resolves.toBe("internal error");
  });

  it("defaults to port 8080 when no options are given", async () => {
    const server = await listen(async () => new Response("ok"));
    servers.push(server);
    expect(server.port).toBe(8080);
    const res = await fetch(`http://127.0.0.1:${server.port}/anything`);
    expect(res.status).toBe(200);
    await expect(res.text()).resolves.toBe("ok");
  });

  it("rejects when the port is already taken", async () => {
    const server = await listen(async () => new Response("ok"), { port: 0 });
    servers.push(server);
    await expect(listen(async () => new Response("ok"), { port: server.port })).rejects.toThrow();
  });

  it("stops accepting connections after close", async () => {
    const server = await listen(async () => new Response("ok"), { port: 0 });
    const before = await fetch(`http://127.0.0.1:${server.port}/`);
    expect(before.status).toBe(200);
    await server.close();
    await expect(fetch(`http://127.0.0.1:${server.port}/`)).rejects.toThrow();
  });

  it("turns a failing response body into a plain 500 response", async () => {
    const server = await listen(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull: (controller) => {
              controller.error(new Error("boom"));
            },
          }),
        ),
      { port: 0 },
    );
    servers.push(server);
    const res = await fetch(`http://127.0.0.1:${server.port}/`);
    expect(res.status).toBe(500);
    await expect(res.text()).resolves.toBe("internal error");
  });

  it("sends no body bytes for HEAD, visible on a raw socket", async () => {
    const server = await listen(async () => Response.json({ ok: true }), { port: 0 });
    servers.push(server);
    const raw = await new Promise<string>((resolvePromise, rejectPromise) => {
      const socket = connect(server.port, "127.0.0.1", () => {
        socket.write("HEAD / HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n");
      });
      const chunks: Buffer[] = [];
      socket.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });
      socket.on("end", () => {
        resolvePromise(Buffer.concat(chunks).toString("utf8"));
      });
      socket.on("error", rejectPromise);
    });
    const splitAt = raw.indexOf("\r\n\r\n");
    expect(splitAt).toBeGreaterThan(0);
    expect(raw.slice(splitAt + 4)).toBe("");
  });
});

describe("listen streaming", () => {
  const servers: BackendServer[] = [];

  afterAll(async () => {
    await Promise.all(servers.map(async (server) => server.close()));
  });

  it("streams SSE responses chunk by chunk and ends empty responses cleanly", async () => {
    const holder: { stream: SseStream | null } = { stream: null };
    const server = await listen(
      async (request): Promise<Response> => {
        const { pathname } = new URL(request.url);
        if (pathname === "/empty") {
          return new Response(null, { status: 204 });
        }
        if (pathname === "/blank") {
          return new Response(
            new ReadableStream<Uint8Array>({
              start: (controller): void => {
                controller.close();
              },
            }),
          );
        }
        holder.stream = createSseStream();
        return holder.stream.response;
      },
      { port: 0 },
    );
    servers.push(server);
    const empty = await fetch(`http://127.0.0.1:${server.port}/empty`);
    expect(empty.status).toBe(204);
    await expect(empty.text()).resolves.toBe("");
    const blank = await fetch(`http://127.0.0.1:${server.port}/blank`);
    expect(blank.status).toBe(200);
    await expect(blank.text()).resolves.toBe("");
    const pending = fetch(`http://127.0.0.1:${server.port}/events`);
    await vi.waitFor(() => {
      expect(holder.stream).not.toBeNull();
    });
    const stream = holder.stream as SseStream;
    stream.send({ data: "first" });
    const res = await pending;
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    const first = await reader.read();
    expect(decoder.decode(first.value)).toBe("data: first\n\n");
    stream.send({ data: "second" });
    const second = await reader.read();
    expect(decoder.decode(second.value)).toBe("data: second\n\n");
    stream.close();
    const end = await reader.read();
    expect(end.done).toBe(true);
  });
});

describe("toFetchRequest header shapes", () => {
  it("skips undefined header values and joins array values", async () => {
    const req = {
      headers: { host: "localhost", "x-empty": undefined, "x-multi": ["a", "b"] },
      method: "GET",
      url: "/shape",
    } as unknown as IncomingMessage;
    const request = await toFetchRequest(req);
    expect(request.headers.get("host")).toBe("localhost");
    expect(request.headers.get("x-empty")).toBeNull();
    expect(request.headers.get("x-multi")).toBe("a, b");
  });
});

describe("request body shapes over HTTP", () => {
  it("covers empty and multi-chunk request bodies", async () => {
    const server = await listen(
      async (request) => Response.json({ length: (await request.text()).length }),
      { port: 0 },
    );

    const empty = await fetch(`http://127.0.0.1:${server.port}/empty`, { method: "POST" });
    await expect(empty.json()).resolves.toEqual({ length: 0 });
    const large = await fetch(`http://127.0.0.1:${server.port}/large`, {
      body: "x".repeat(200_000),
      method: "POST",
    });
    await expect(large.json()).resolves.toEqual({ length: 200_000 });
    await server.close();
  });
});
