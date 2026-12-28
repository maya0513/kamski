import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { normalizeClientIp, setClientIp } from "../client-ip.ts";
import { errorMessage } from "../error.ts";
import { assertLifecycle, type Lifecycle } from "../lifecycle.ts";
import {
  prepareWebSocket,
  settleWebSocketUpgrade,
  type SocketTransport,
  type SocketUpgradeResult,
} from "./websocket.ts";

export interface ListenOptions {
  host?: string | undefined;
  lifecycle?: Lifecycle | undefined;
  maxConnections?: number | undefined;
  onUpgrade?(
    request: Request,
    transport: SocketTransport,
  ): Promise<boolean | SocketUpgradeResult> | boolean | SocketUpgradeResult;
  port?: number | undefined;
  trustedClientIpHeader?: string | undefined;
}

export interface ServerHandle {
  close(): Promise<void>;
  port: number;
  shutdown(): Promise<void>;
  readonly shuttingDown: boolean;
}

export interface ToFetchRequestOptions {
  trustedClientIpHeader?: string | undefined;
}

export type BackendServer = ServerHandle;

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function assertTrustedHeader(name: string | undefined): void {
  if (name !== undefined && !HEADER_NAME.test(name)) {
    throw new Error("trustedClientIpHeader is not a valid header name");
  }
}

function clientIpOf(
  request: IncomingMessage,
  trustedClientIpHeader: string | undefined,
): string | undefined {
  if (trustedClientIpHeader !== undefined) {
    const declared = request.headers[trustedClientIpHeader.toLowerCase()];
    const first = Array.isArray(declared) ? declared[0] : declared;
    if (first !== undefined) {
      const comma = first.indexOf(",");
      const candidate = (comma === -1 ? first : first.slice(0, comma)).trim();
      const normalized = normalizeClientIp(candidate);
      if (normalized !== undefined) {
        return normalized;
      }
    }
  }
  const socket: unknown = Reflect.get(request, "socket");
  const remote: unknown =
    typeof socket === "object" && socket !== null
      ? Reflect.get(socket, "remoteAddress")
      : undefined;
  return typeof remote === "string" ? normalizeClientIp(remote) : undefined;
}

export async function toFetchRequest(
  request: IncomingMessage,
  options: ToFetchRequestOptions = {},
): Promise<Request> {
  assertTrustedHeader(options.trustedClientIpHeader);
  const method = request.method ?? "GET";
  if (["CONNECT", "TRACE", "TRACK"].includes(method)) {
    throw new Error(`unsupported method ${method}`);
  }
  const target = request.url ?? "/";
  if (!target.startsWith("/") || target.startsWith("//")) {
    throw new Error("request target must be in origin-form");
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value !== undefined) {
      headers.set(name, Array.isArray(value) ? value.join(name === "cookie" ? "; " : ", ") : value);
    }
  }
  const host = headers.get("host") ?? "localhost";
  const init: RequestInit & { duplex?: string } = { headers, method };
  if (method !== "GET" && method !== "HEAD") {
    init.body = request as unknown as BodyInit;
    init.duplex = "half";
  } else if (typeof request.resume === "function") {
    request.resume();
  }
  const fetchRequest = new Request(`http://${host}${target}`, init);
  const clientIp = clientIpOf(request, options.trustedClientIpHeader);
  if (clientIp !== undefined) {
    setClientIp(fetchRequest, clientIp);
  }
  return fetchRequest;
}

export async function sendFetchResponse(
  request: { method?: string | undefined },
  target: ServerResponse,
  response: Response,
): Promise<void> {
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of response.headers) {
    if (!HOP_BY_HOP.has(name) && name !== "set-cookie") {
      headers[name] = value;
    }
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) {
    headers["set-cookie"] = cookies;
  }
  target.writeHead(response.status, headers);
  target.flushHeaders();
  if (request.method === "HEAD" || response.body === null) {
    target.end();
    return;
  }
  const reader = response.body.getReader();
  const client = { gone: false };
  target.on("close", () => {
    client.gone = true;
    void reader.cancel().catch(() => null);
  });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || client.gone) {
        break;
      }
      if (!target.write(value)) {
        await new Promise<void>((resolvePromise) => {
          target.once("drain", resolvePromise);
          target.once("close", resolvePromise);
        });
      }
    }
    if (!client.gone) {
      target.end();
    }
  } catch (error) {
    target.destroy(error instanceof Error ? error : new Error("stream failed"));
  }
}

interface ListenState {
  drainWaiters: (() => void)[];
  handler(request: Request): Promise<Response>;
  inFlight: number;
  lifecycle: Lifecycle | null;
  options: ListenOptions;
  server: Server;
  shutdownPromise: Promise<void> | null;
  shuttingDown: boolean;
  signalListeners: [string, () => void][];
  sockets: Set<Socket>;
}

function checkDrain(state: ListenState): void {
  if (state.inFlight === 0) {
    for (const resolve of state.drainWaiters.splice(0)) {
      resolve();
    }
  }
}

async function fetchRequestOf(
  state: ListenState,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<Request | null> {
  try {
    return await toFetchRequest(request, {
      trustedClientIpHeader: state.options.trustedClientIpHeader,
    });
  } catch (error) {
    const message = errorMessage(error);
    if (message.startsWith("unsupported method")) {
      response.writeHead(405, { "content-type": "text/plain" });
      response.end("method not allowed");
    } else {
      response.writeHead(400, { "content-type": "text/plain" });
      response.end("bad request");
    }
    return null;
  }
}

async function handleHttp(
  state: ListenState,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const target = request.url as string;
  const pathname = target.split("?")[0] as string;
  if (
    state.shuttingDown &&
    (state.lifecycle === null || !state.lifecycle.healthPaths.has(pathname))
  ) {
    response.writeHead(503, { "content-type": "text/plain" });
    response.end("shutting down");
    return;
  }
  state.inFlight += 1;
  try {
    const fetchRequest = await fetchRequestOf(state, request, response);
    if (fetchRequest === null) {
      return;
    }
    let result: Response | null = null;
    try {
      result = await state.handler(fetchRequest);
    } catch {
      response.writeHead(500, { "content-type": "text/plain" });
      response.end("internal error");
    }
    if (result !== null) {
      await sendFetchResponse(fetchRequest, response, result);
    }
  } finally {
    state.inFlight -= 1;
    checkDrain(state);
  }
}

async function handleUpgrade(
  state: ListenState,
  args: { head: Buffer; request: IncomingMessage; socket: Socket },
): Promise<void> {
  const { head, request, socket } = args;
  if (state.options.onUpgrade === undefined) {
    socket.end("HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    return;
  }
  const pending = prepareWebSocket(request, socket, head);
  if (pending === null) {
    return;
  }
  try {
    const fetchRequest = await toFetchRequest(request, {
      trustedClientIpHeader: state.options.trustedClientIpHeader,
    });
    const result = await state.options.onUpgrade(fetchRequest, pending.transport);
    await settleWebSocketUpgrade(pending, result);
  } catch {
    socket.destroy();
  }
}

async function closeServer(state: ListenState): Promise<void> {
  return new Promise<void>((resolvePromise) => {
    state.server.close(() => {
      resolvePromise();
    });
  });
}

async function drainInFlight(state: ListenState): Promise<void> {
  while (state.inFlight > 0) {
    await new Promise<void>((resolvePromise) => {
      state.drainWaiters.push(resolvePromise);
    });
  }
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 10);
  });
  if (state.inFlight > 0) {
    await drainInFlight(state);
  }
}

async function runShutdown(state: ListenState): Promise<void> {
  const closing = closeServer(state);
  const drainTimeoutMs = state.lifecycle?.drainTimeoutMs ?? 10_000;
  await Promise.race([
    drainInFlight(state),
    new Promise<void>((resolvePromise) => {
      setTimeout(resolvePromise, drainTimeoutMs).unref();
    }),
  ]);
  for (const socket of state.sockets) {
    socket.destroy();
  }
  await closing;
  if (state.lifecycle !== null) {
    await state.lifecycle.runShutdownHooks();
  }
}

async function shutdown(state: ListenState): Promise<void> {
  if (state.shutdownPromise !== null) {
    return state.shutdownPromise;
  }
  state.shuttingDown = true;
  state.lifecycle?.beginShutdown();
  state.shutdownPromise = runShutdown(state);
  return state.shutdownPromise;
}

function registerSignals(state: ListenState): void {
  if (state.lifecycle === null || state.lifecycle.signals === false) {
    return;
  }
  for (const signal of state.lifecycle.signals) {
    const listener = (): void => {
      for (const [name, registered] of state.signalListeners) {
        process.removeListener(name, registered);
      }
      shutdown(state).catch(() => {
        process.exitCode = 1;
      });
    };
    state.signalListeners.push([signal, listener]);
    process.on(signal, listener);
  }
}

export async function listen(
  handler: (request: Request) => Promise<Response>,
  options: ListenOptions = {},
): Promise<ServerHandle> {
  assertTrustedHeader(options.trustedClientIpHeader);
  if (
    options.maxConnections !== undefined &&
    (!Number.isInteger(options.maxConnections) || options.maxConnections < 1)
  ) {
    throw new Error("maxConnections must be a positive integer");
  }
  const state: ListenState = {
    drainWaiters: [],
    handler,
    inFlight: 0,
    lifecycle: options.lifecycle === undefined ? null : assertLifecycle(options.lifecycle),
    options,
    server: null as unknown as Server,
    shutdownPromise: null,
    shuttingDown: false,
    signalListeners: [],
    sockets: new Set<Socket>(),
  };
  state.server = createServer((request, response) => {
    void handleHttp(state, request, response);
  });
  state.server.on("connection", (socket: Socket) => {
    state.sockets.add(socket);
    socket.on("close", () => {
      state.sockets.delete(socket);
    });
  });
  if (options.maxConnections !== undefined) {
    state.server.maxConnections = options.maxConnections;
  }
  state.server.on("upgrade", (request, socket: Socket, head: Buffer) => {
    void handleUpgrade(state, { head, request, socket });
  });
  registerSignals(state);
  await new Promise<void>((resolvePromise, rejectPromise) => {
    state.server.once("error", rejectPromise);
    state.server.listen(options.port ?? 8080, options.host ?? "127.0.0.1", () => {
      resolvePromise();
    });
  });
  const { port } = state.server.address() as { port: number };
  return {
    close: async (): Promise<void> => {
      for (const [name, listener] of state.signalListeners) {
        process.removeListener(name, listener);
      }
      for (const socket of state.sockets) {
        socket.destroy();
      }
      await closeServer(state);
    },
    port,
    shutdown: async (): Promise<void> => {
      await shutdown(state);
    },
    get shuttingDown(): boolean {
      return state.shuttingDown;
    },
  };
}
