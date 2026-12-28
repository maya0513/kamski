import type { IncomingMessage } from "node:http";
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

describe("listen edges", () => {
  it("defaults a missing method and url and reads a trusted header array", async () => {
    const request = await toFetchRequest(
      {
        headers: { "x-real-ip": ["198.51.100.4", "10.0.0.1"] },
        socket: { remoteAddress: "10.0.0.1" },
      } as unknown as IncomingMessage,
      { trustedClientIpHeader: "x-real-ip" },
    );
    expect(request.method).toBe("GET");
    expect(new URL(request.url).pathname).toBe("/");
    expect(requestClientIp(request)).toBe("198.51.100.4");
  });

  it("answers 500 when the handler throws a non-error", async () => {
    await withServer(
      async () => {
        const failure: unknown = "handler string failure";
        throw failure;
      },
      async (base) => {
        const response = await fetch(`${base}/`);
        expect(response.status).toBe(500);
      },
    );
  });

  it("destroys the response when the body stream errors with a non-error", async () => {
    await withServer(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("partial"));
              controller.error("stream string failure");
            },
          }),
        ),
      async (base) => {
        const body = async (): Promise<string> => {
          const response = await fetch(`${base}/`);
          return response.text();
        };
        await expect(body()).rejects.toThrow();
      },
    );
  });

  it("shuts down without a lifecycle declaration", async () => {
    const server = await listen(async () => new Response("ok"), { port: 0 });
    await server.shutdown();
  });
});

describe("trusted header list value", () => {
  it("reads the first address of a comma-separated trusted header", async () => {
    const request = await toFetchRequest(
      {
        headers: { "x-real-ip": "198.51.100.4, 10.0.0.1" },
        method: "GET",
        socket: { remoteAddress: "10.0.0.1" },
        url: "/items",
      } as unknown as IncomingMessage,
      { trustedClientIpHeader: "x-real-ip" },
    );
    expect(requestClientIp(request)).toBe("198.51.100.4");
  });
});
