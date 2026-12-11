import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface ServerHandle {
  port: number;
  close(): Promise<void>;
}

export type BackendServer = ServerHandle;

export interface ListenOptions {
  port?: number;
}

export async function toFetchRequest(req: IncomingMessage): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      headers.set(name, value.join(", "));
    } else {
      headers.set(name, value as string);
    }
  }
  const method = req.method as string;
  if (method === "GET" || method === "HEAD") {
    return new Request(`http://localhost${req.url as string}`, { headers, method });
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return new Request(`http://localhost${req.url as string}`, {
    body: Buffer.concat(chunks),
    headers,
    method,
  });
}

export async function sendFetchResponse(
  req: IncomingMessage,
  res: ServerResponse,
  response: Response,
): Promise<void> {
  res.statusCode = response.status;
  for (const [name, value] of response.headers) {
    if (name !== "set-cookie") {
      res.setHeader(name, value);
    }
  }
  const setCookies = response.headers.getSetCookie();
  if (setCookies.length > 0) {
    res.setHeader("set-cookie", setCookies);
  }
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  if (response.body === null) {
    res.end();
    return;
  }
  const reader = response.body.getReader();
  const first = await reader.read();
  if (!first.done) {
    res.write(first.value);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      res.write(value);
    }
  }
  res.end();
}

export async function listen(
  handler: (request: Request) => Promise<Response>,
  options?: ListenOptions,
): Promise<ServerHandle> {
  const http: Server = createServer((req, res) => {
    (async (): Promise<void> => {
      const request = await toFetchRequest(req),
        response = await handler(request);
      await sendFetchResponse(req, res, response);
    })().catch(() => {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end("internal error");
    });
  });
  await new Promise<void>((resolvePromise, rejectPromise) => {
    http.once("error", rejectPromise);
    http.listen(options?.port ?? 8080, "127.0.0.1", resolvePromise);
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
