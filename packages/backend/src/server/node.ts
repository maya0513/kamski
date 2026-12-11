import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";

export interface ServerHandle {
  port: number;
  close(): Promise<void>;
}

export type BackendServer = ServerHandle;

export interface ListenOptions {
  port?: number;
  host?: string;
  maxConnections?: number;
}

const HOP_BY_HOP = new Set([
  "connection",
  "content-length",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

export async function toFetchRequest(req: IncomingMessage): Promise<Request> {
  await Promise.resolve();
  const url = req.url as string;
  if (!url.startsWith("/") || url.startsWith("//")) {
    throw new TypeError("only origin-form request targets are supported");
  }
  const headers = new Headers();
  for (const name of Object.keys(req.headers)) {
    const value = req.headers[name];
    if (value !== undefined) {
      headers.set(name, Array.isArray(value) ? value.join(name === "cookie" ? "; " : ", ") : value);
    }
  }
  const method = req.method as string;
  if (method === "GET" || method === "HEAD") {
    if (typeof req.resume === "function") {
      req.resume();
    }
    return new Request(`http://localhost${url}`, { headers, method });
  }
  const body = Readable.toWeb(req) as ReadableStream<Uint8Array>;
  return new Request(`http://localhost${url}`, {
    body,
    duplex: "half",
    headers,
    method,
  } as RequestInit);
}

export async function sendFetchResponse(
  req: IncomingMessage,
  res: ServerResponse,
  response: Response,
): Promise<void> {
  res.statusCode = response.status;
  let hasSetCookie = false;
  for (const [name, value] of response.headers) {
    if (name === "set-cookie") {
      hasSetCookie = true;
    } else if (!HOP_BY_HOP.has(name)) {
      res.setHeader(name, value);
    }
  }
  if (hasSetCookie) {
    res.setHeader("set-cookie", response.headers.getSetCookie());
  }
  if (req.method === "HEAD" || response.body === null) {
    await response.body?.cancel();
    res.end();
    return;
  }
  const reader = response.body.getReader();
  const state = { closed: false };
  const onClose = (): void => {
    state.closed = true;
    void reader.cancel();
  };
  res.once("close", onClose);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || state.closed) {
        break;
      }
      if (!res.write(value)) {
        await new Promise<void>((resolvePromise) => {
          res.once("drain", resolvePromise);
          res.once("close", resolvePromise);
        });
      }
    }
  } finally {
    res.removeListener("close", onClose);
  }
  if (!state.closed && !res.writableEnded) {
    res.end();
  }
}

export async function listen(
  handler: (request: Request) => Promise<Response>,
  options?: ListenOptions,
): Promise<ServerHandle> {
  const serve = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const request = await toFetchRequest(req),
        response = await handler(request);
      await sendFetchResponse(req, res, response);
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
      } else if (error instanceof TypeError && error.message.includes("origin-form")) {
        res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
        res.end("bad request");
      } else {
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        res.end("internal error");
      }
    }
  };
  const http: Server = createServer((req, res) => {
    void serve(req, res);
  });
  http.headersTimeout = 60_000;
  http.keepAliveTimeout = 5000;
  if (options?.maxConnections !== undefined) {
    if (!Number.isInteger(options.maxConnections) || options.maxConnections <= 0) {
      throw new TypeError("maxConnections must be a positive integer");
    }
    http.maxConnections = options.maxConnections;
  }
  await new Promise<void>((resolvePromise, rejectPromise) => {
    http.once("error", rejectPromise);
    http.listen(options?.port ?? 8080, options?.host ?? "127.0.0.1", resolvePromise);
  });
  const address = http.address() as AddressInfo;
  return {
    close: async (): Promise<void> => {
      await new Promise<void>((resolvePromise) => {
        http.close(() => {
          resolvePromise();
        });
        http.closeIdleConnections();
      });
    },
    port: address.port,
  };
}
