import { request as httpRequest, type IncomingMessage } from "node:http";
import { connect } from "node:net";
import { describe, expect, it } from "vite-plus/test";
import { requestClientIp } from "./client-ip.ts";
import { listen, toFetchRequest, type ServerHandle } from "./server/node.ts";

async function withServer(
  handler: (request: Request) => Promise<Response>,
  run: (base: string, server: ServerHandle) => Promise<void>,
): Promise<void> {
  const server = await listen(handler, { port: 0 });
  try {
    await run(`http://127.0.0.1:${server.port}`, server);
  } finally {
    await server.close();
  }
}

describe("listen", () => {
  it("serves requests and responses over HTTP", async () => {
    await withServer(
      async (request) => {
        const body = request.method === "POST" ? await request.text() : "";
        return new Response(`${request.method} ${new URL(request.url).pathname} ${body}`, {
          headers: { "x-answer": "yes" },
        });
      },
      async (base) => {
        const get = await fetch(`${base}/items`);
        expect(get.status).toBe(200);
        expect(get.headers.get("x-answer")).toBe("yes");
        expect(await get.text()).toBe("GET /items ");
        const post = await fetch(`${base}/items`, { body: "hello", method: "POST" });
        expect(await post.text()).toBe("POST /items hello");
      },
    );
  });

  it("passes headers through, joining repeated cookies", async () => {
    await withServer(
      async (request) =>
        Response.json({
          cookie: request.headers.get("cookie"),
          plain: request.headers.get("x-plain"),
        }),
      async (base, server) => {
        const body = await new Promise<string>((resolvePromise, rejectPromise) => {
          const req = httpRequest({ host: "127.0.0.1", path: "/", port: server.port }, (res) => {
            let data = "";
            res.on("data", (chunk: Buffer) => {
              data += chunk.toString();
            });
            res.on("end", () => {
              resolvePromise(data);
            });
          });
          req.on("error", rejectPromise);
          req.setHeader("cookie", ["a=1", "b=2"]);
          req.setHeader("x-plain", ["one", "two"]);
          req.end();
        });
        expect(JSON.parse(body)).toEqual({ cookie: "a=1; b=2", plain: "one, two" });
        expect(base).toContain("127.0.0.1");
      },
    );
  });

  it("sends set-cookie headers and drops hop-by-hop headers", async () => {
    await withServer(
      async () => {
        const headers = new Headers({ connection: "keep-alive", "x-plain": "yes" });
        headers.append("set-cookie", "a=1; Path=/");
        headers.append("set-cookie", "b=2; Path=/");
        return new Response("ok", { headers });
      },
      async (base) => {
        const response = await fetch(`${base}/`);
        expect(response.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/"]);
        expect(await response.text()).toBe("ok");
      },
    );
  });

  it("answers HEAD and empty bodies without a payload", async () => {
    await withServer(
      async (request) =>
        new URL(request.url).pathname === "/empty"
          ? new Response(null, { status: 204 })
          : new Response("body"),
      async (base) => {
        const head = await fetch(`${base}/`, { method: "HEAD" });
        expect(head.status).toBe(200);
        expect(await head.text()).toBe("");
        const empty = await fetch(`${base}/empty`);
        expect(empty.status).toBe(204);
      },
    );
  });

  it("streams chunked responses", async () => {
    await withServer(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("one-"));
              controller.enqueue(new TextEncoder().encode("two"));
              controller.close();
            },
          }),
        ),
      async (base) => {
        const response = await fetch(`${base}/`);
        expect(await response.text()).toBe("one-two");
      },
    );
  });

  it("answers 500 when the handler throws", async () => {
    await withServer(
      async () => {
        throw new Error("handler failed");
      },
      async (base) => {
        const response = await fetch(`${base}/`);
        expect(response.status).toBe(500);
        expect(await response.text()).toBe("internal error");
      },
    );
  });

  it("answers 400 for non-origin-form request targets", async () => {
    await withServer(
      async () => new Response("ok"),
      async (_base, server) => {
        const raw = await new Promise<string>((resolvePromise, rejectPromise) => {
          const socket = connect(server.port, "127.0.0.1", () => {
            socket.end("GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n");
          });
          let data = "";
          socket.on("data", (chunk: Buffer) => {
            data += chunk.toString();
          });
          socket.on("end", () => {
            resolvePromise(data);
          });
          socket.on("error", rejectPromise);
        });
        expect(raw).toContain("400");
        expect(raw).toContain("bad request");
      },
    );
  });
});
describe("streaming response headers", () => {
  it("flushes streaming response headers before the first chunk", async () => {
    let release: (() => void) | undefined;
    await withServer(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              release = () => {
                controller.enqueue(new TextEncoder().encode("late chunk"));
                controller.close();
              };
            },
          }),
          { headers: { "content-type": "text/event-stream", "x-stream": "open" } },
        ),
      async (base) => {
        const response = await fetch(`${base}/events`);
        expect(response.status).toBe(200);
        expect(response.headers.get("x-stream")).toBe("open");
        release?.();
        expect(await response.text()).toBe("late chunk");
      },
    );
  });
});

describe("listen streaming", () => {
  it("waits for drain on large chunks", async () => {
    const payload = new Uint8Array(1024 * 1024).fill(97);
    await withServer(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(payload);
              controller.enqueue(payload);
              controller.close();
            },
          }),
        ),
      async (base) => {
        const response = await fetch(`${base}/`);
        const body = await response.arrayBuffer();
        expect(body.byteLength).toBe(payload.byteLength * 2);
      },
    );
  });

  it("destroys the socket when the stream fails after headers", async () => {
    await withServer(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            async pull(controller) {
              controller.enqueue(new TextEncoder().encode("partial"));
              await new Promise((resolvePromise) => {
                setTimeout(resolvePromise, 20);
              });
              controller.error(new Error("stream failed"));
            },
          }),
        ),
      async (base) => {
        await expect(fetch(`${base}/`).then(async (r) => r.text())).rejects.toThrow();
      },
    );
  });

  it("stops streaming when the client disconnects", async () => {
    let cancelled = false;
    await withServer(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            cancel() {
              cancelled = true;
            },
            start(controller) {
              controller.enqueue(new TextEncoder().encode("first"));
            },
          }),
        ),
      async (_base, server) => {
        await new Promise<void>((resolvePromise, rejectPromise) => {
          const socket = connect(server.port, "127.0.0.1", () => {
            socket.end("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
          });
          socket.once("data", () => {
            socket.destroy();
            resolvePromise();
          });
          socket.on("error", rejectPromise);
        });
        await new Promise((resolvePromise) => {
          setTimeout(resolvePromise, 100);
        });
        expect(cancelled).toBe(true);
      },
    );
  });

  it("attaches the socket peer as the client ip and reads a trusted header only when declared", async () => {
    const seen: (string | undefined)[] = [];
    const direct = await listen(
      async (request) => {
        seen.push(requestClientIp(request));
        return new Response("ok");
      },
      { port: 0 },
    );
    try {
      await fetch(`http://127.0.0.1:${direct.port}/`, {
        headers: { "x-forwarded-for": "203.0.113.7" },
      });
    } finally {
      await direct.close();
    }
    const proxied = await listen(
      async (request) => {
        seen.push(requestClientIp(request));
        return new Response("ok");
      },
      { port: 0, trustedClientIpHeader: "x-forwarded-for" },
    );
    try {
      await fetch(`http://127.0.0.1:${proxied.port}/`, {
        headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" },
      });
      await fetch(`http://127.0.0.1:${proxied.port}/`);
    } finally {
      await proxied.close();
    }
    expect(seen).toEqual(["127.0.0.1", "203.0.113.7", "127.0.0.1"]);
    await expect(
      listen(async () => new Response("ok"), { port: 0, trustedClientIpHeader: "bad header" }),
    ).rejects.toThrow("trustedClientIpHeader is not a valid header name");
  });

  it("validates maxConnections", async () => {
    await expect(
      listen(async () => new Response("ok"), { maxConnections: 0, port: 0 }),
    ).rejects.toThrow("maxConnections must be a positive integer");
    await expect(
      listen(async () => new Response("ok"), { maxConnections: 1.5, port: 0 }),
    ).rejects.toThrow("maxConnections must be a positive integer");
    const server = await listen(async () => new Response("ok"), { maxConnections: 4, port: 0 });
    await server.close();
  });
});

describe("toFetchRequest", () => {
  it("skips undefined headers and tolerates a missing resume", async () => {
    const req = {
      headers: { cookie: ["a=1", "b=2"], "x-a": ["one", "two"], "x-missing": undefined },
      method: "GET",
      url: "/items",
    } as unknown as IncomingMessage;
    const request = await toFetchRequest(req);
    expect(request.headers.get("x-a")).toBe("one, two");
    expect(request.headers.get("cookie")).toBe("a=1; b=2");
    expect(request.headers.get("x-missing")).toBeNull();
  });

  it("attaches the client ip from the socket or the declared trusted header", async () => {
    const base = { headers: {}, method: "GET", url: "/items" };
    const fromSocket = await toFetchRequest({
      ...base,
      socket: { remoteAddress: "::ffff:192.0.2.5" },
    } as unknown as IncomingMessage);
    expect(requestClientIp(fromSocket)).toBe("192.0.2.5");
    const invalidSocket = await toFetchRequest({
      ...base,
      socket: { remoteAddress: "not-an-ip" },
    } as unknown as IncomingMessage);
    expect(requestClientIp(invalidSocket)).toBeUndefined();
    const noRemote = await toFetchRequest({
      ...base,
      socket: {},
    } as unknown as IncomingMessage);
    expect(requestClientIp(noRemote)).toBeUndefined();
    const fromHeader = await toFetchRequest(
      {
        ...base,
        headers: { "x-real-ip": "198.51.100.4" },
        socket: { remoteAddress: "10.0.0.1" },
      } as unknown as IncomingMessage,
      { trustedClientIpHeader: "x-real-ip" },
    );
    expect(requestClientIp(fromHeader)).toBe("198.51.100.4");
    const invalidHeader = await toFetchRequest(
      {
        ...base,
        headers: { "x-real-ip": "spoofed" },
        socket: { remoteAddress: "10.0.0.1" },
      } as unknown as IncomingMessage,
      { trustedClientIpHeader: "x-real-ip" },
    );
    expect(requestClientIp(invalidHeader)).toBe("10.0.0.1");
    await expect(
      toFetchRequest(base as unknown as IncomingMessage, { trustedClientIpHeader: "bad header" }),
    ).rejects.toThrow("trustedClientIpHeader is not a valid header name");
  });

  it("rejects forbidden methods with 405 instead of 500", async () => {
    await withServer(
      async () => new Response("ok"),
      async (_base, server) => {
        const status = await new Promise<number>((resolvePromise, rejectPromise) => {
          const req = httpRequest(
            { host: "127.0.0.1", method: "TRACE", path: "/", port: server.port },
            (res) => {
              res.resume();
              res.on("end", () => {
                resolvePromise(res.statusCode ?? 0);
              });
            },
          );
          req.on("error", rejectPromise);
          req.end();
        });
        expect(status).toBe(405);
      },
    );
    const req = { headers: {}, method: "CONNECT", url: "/" } as unknown as IncomingMessage;
    await expect(toFetchRequest(req)).rejects.toThrow("unsupported method CONNECT");
  });

  it("rejects protocol-relative targets", async () => {
    const req = { headers: {}, method: "GET", url: "//example.com/" } as unknown as IncomingMessage;
    await expect(toFetchRequest(req)).rejects.toThrow("origin-form");
  });

  it("listens on the default port without options", async () => {
    const server = await listen(async () => new Response("ok"));
    expect(server.port).toBe(8080);
    await server.close();
  });
});
