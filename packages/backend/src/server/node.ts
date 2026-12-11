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

const EMPTY_BODY = Buffer.alloc(0);

export async function toFetchRequest(req: IncomingMessage): Promise<Request> {
  const headers: Record<string, string> = {};
  for (const name of Object.keys(req.headers)) {
    const value = req.headers[name];
    if (value !== undefined) {
      headers[name] = Array.isArray(value) ? value.join(", ") : value;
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
  let body: Buffer = EMPTY_BODY;
  if (chunks.length === 1) {
    body = chunks[0] as Buffer;
  } else if (chunks.length > 1) {
    body = Buffer.concat(chunks);
  }
  return new Request(`http://localhost${req.url as string}`, {
    body: body as BodyInit,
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
  let hasSetCookie = false;
  for (const [name, value] of response.headers) {
    if (name === "set-cookie") {
      hasSetCookie = true;
    } else {
      res.setHeader(name, value);
    }
  }
  if (hasSetCookie) {
    res.setHeader("set-cookie", response.headers.getSetCookie());
  }
  if (req.method === "HEAD" || response.body === null) {
    res.end();
    return;
  }
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    res.write(value);
  }
  res.end();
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
    } catch {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end("internal error");
    }
  };
  const http: Server = createServer((req, res) => {
    void serve(req, res);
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
