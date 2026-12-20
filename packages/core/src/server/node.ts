import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { clientIpFromHeaderValue, normalizeClientIp, setClientIp } from "../client-ip.ts";
import { assertPositiveInteger } from "../assert.ts";
import { isHttpToken } from "../http-token.ts";
import { assertLifecycle, type Lifecycle } from "../lifecycle.ts";
import type { SocketUpgradeResult } from "../outputs.ts";
import { prepareWebSocket, settleWebSocketUpgrade, type WebSocketTransport } from "./websocket.ts";

export interface ServerHandle {
  port: number;
  readonly shuttingDown: boolean;
  close(): Promise<void>;
  shutdown(): Promise<void>;
}

export type BackendServer = ServerHandle;

export interface ListenOptions {
  onUpgrade?(
    request: Request,
    transport: WebSocketTransport,
  ): Promise<boolean | SocketUpgradeResult>;
  port?: number;
  host?: string;
  maxConnections?: number;
  trustedClientIpHeader?: string | undefined;
  lifecycle?: Lifecycle | undefined;
}

export interface ToFetchRequestOptions {
  trustedClientIpHeader?: string | undefined;
}

function assertTrustedClientIpHeader(name: string | undefined): void {
  if (name !== undefined && !isHttpToken(name)) {
    throw new Error(`trustedClientIpHeader is not a valid header name: ${name}`);
  }
}

function attachClientIp(
  request: Request,
  req: IncomingMessage,
  trustedClientIpHeader: string | undefined,
): void {
  if (trustedClientIpHeader !== undefined) {
    const ip = clientIpFromHeaderValue(request.headers.get(trustedClientIpHeader));
    if (ip !== undefined) {
      setClientIp(request, ip);
      return;
    }
  }
  const remote = (req.socket as { remoteAddress?: string } | undefined)?.remoteAddress;
  if (remote !== undefined) {
    const ip = normalizeClientIp(remote);
    if (ip !== undefined) {
      setClientIp(request, ip);
    }
  }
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

export async function toFetchRequest(
  req: IncomingMessage,
  options?: ToFetchRequestOptions,
): Promise<Request> {
  assertTrustedClientIpHeader(options?.trustedClientIpHeader);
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
  if (method === "CONNECT" || method === "TRACE" || method === "TRACK") {
    throw new TypeError(`unsupported method ${method}`);
  }
  if (method === "GET" || method === "HEAD") {
    if (typeof req.resume === "function") {
      req.resume();
    }
    const request = new Request(`http://localhost${url}`, { headers, method });
    attachClientIp(request, req, options?.trustedClientIpHeader);
    return request;
  }
  const body = Readable.toWeb(req) as ReadableStream<Uint8Array>,
    request = new Request(`http://localhost${url}`, {
      body,
      duplex: "half",
      headers,
      method,
    } as RequestInit);
  attachClientIp(request, req, options?.trustedClientIpHeader);
  return request;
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
  if (response.headers.get("content-type")?.startsWith("text/event-stream") === true) {
    res.flushHeaders();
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

interface ServeState {
  inFlight: number;
  shuttingDown: boolean;
  waiters: (() => void)[];
}

function createShutdown(
  http: Server,
  state: ServeState,
  lifecycle: Lifecycle | undefined,
): () => Promise<void> {
  let shutdownPromise: Promise<void> | null = null;
  const onSignal = (): void => {
    shutdown().catch(() => {
      process.exitCode = 1;
    });
  };
  const shutdown = async (): Promise<void> => {
    shutdownPromise ??= (async (): Promise<void> => {
      state.shuttingDown = true;
      lifecycle?.beginShutdown();
      if (lifecycle !== undefined && lifecycle.signals !== false) {
        for (const signal of lifecycle.signals) {
          process.removeListener(signal, onSignal);
        }
      }
      const closed = new Promise<void>((resolvePromise) => {
        http.close(() => {
          resolvePromise();
        });
      });
      http.closeIdleConnections();
      const deadline = Date.now() + (lifecycle?.drainTimeoutMs ?? 10_000);
      while (state.inFlight > 0 && Date.now() < deadline) {
        const timerState: { timer: ReturnType<typeof setTimeout> | undefined } = {
          timer: undefined,
        };
        await Promise.race([
          new Promise<void>((resolvePromise) => {
            state.waiters.push(resolvePromise);
          }),
          new Promise<void>((resolvePromise) => {
            timerState.timer = setTimeout(resolvePromise, deadline - Date.now());
          }),
        ]);
        clearTimeout(timerState.timer);
        await new Promise<void>((resolvePromise) => {
          setImmediate(resolvePromise);
        });
      }
      http.closeAllConnections();
      await closed;
      await lifecycle?.runShutdownHooks();
    })();
    return shutdownPromise;
  };
  if (lifecycle !== undefined && lifecycle.signals !== false) {
    for (const signal of lifecycle.signals) {
      process.once(signal, onSignal);
    }
  }
  return shutdown;
}

export async function listen(
  handler: (request: Request) => Promise<Response>,
  options?: ListenOptions,
): Promise<ServerHandle> {
  assertTrustedClientIpHeader(options?.trustedClientIpHeader);
  const lifecycle =
      options?.lifecycle === undefined ? undefined : assertLifecycle(options.lifecycle),
    state = { inFlight: 0, shuttingDown: false, waiters: [] as (() => void)[] };
  const serve = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const pathname = (req.url as string).split("?")[0] as string;
    if (state.shuttingDown && lifecycle?.healthPaths.has(pathname) !== true) {
      res.writeHead(503, { connection: "close", "content-type": "text/plain; charset=utf-8" });
      res.end("shutting down");
      return;
    }
    state.inFlight += 1;
    try {
      const request = await toFetchRequest(req, {
          trustedClientIpHeader: options?.trustedClientIpHeader,
        }),
        response = await handler(request);
      await sendFetchResponse(req, res, response);
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
      } else if (error instanceof TypeError && error.message.includes("origin-form")) {
        res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
        res.end("bad request");
      } else if (error instanceof TypeError && error.message.includes("unsupported method")) {
        res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
        res.end("method not allowed");
      } else {
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        res.end("internal error");
      }
    } finally {
      state.inFlight -= 1;
      if (state.inFlight === 0) {
        for (const waiter of state.waiters.splice(0)) {
          waiter();
        }
      }
    }
  };
  const http: Server = createServer((req, res) => {
    void serve(req, res);
  });
  http.on("upgrade", (req, socket, head) => {
    void (async (): Promise<void> => {
      if (options?.onUpgrade === undefined || state.shuttingDown) {
        socket.write("HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      const pending = prepareWebSocket(req, socket, head);
      if (pending === null) {
        return;
      }
      try {
        const request = await toFetchRequest(req, {
          trustedClientIpHeader: options.trustedClientIpHeader,
        });
        const result = await options.onUpgrade(request, pending.transport);
        await settleWebSocketUpgrade(pending, result);
      } catch {
        await pending.reject(Response.json({ error: "internal_error" }, { status: 500 }));
      }
    })();
  });
  http.headersTimeout = 60_000;
  http.keepAliveTimeout = 5000;
  if (options?.maxConnections !== undefined) {
    assertPositiveInteger("maxConnections", options.maxConnections);
    http.maxConnections = options.maxConnections;
  }
  await new Promise<void>((resolvePromise, rejectPromise) => {
    http.once("error", rejectPromise);
    http.listen(options?.port ?? 8080, options?.host ?? "127.0.0.1", resolvePromise);
  });
  const address = http.address() as AddressInfo,
    shutdown = createShutdown(http, state, lifecycle);
  return {
    close: shutdown,
    port: address.port,
    get shuttingDown(): boolean {
      return state.shuttingDown;
    },
    shutdown,
  };
}
