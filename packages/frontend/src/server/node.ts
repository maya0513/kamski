import { fireAndForget } from "../fire-and-forget.ts";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { clientIpFromHeaderValue, normalizeClientIp, setClientIp } from "@kamski-js/core/internal";
import {
  nextCronTime,
  startJobSchedules,
  type AnyJobsDeclaration,
  type Lifecycle,
} from "@kamski-js/core";
import { staticContentSecurityPolicy } from "../routing/csp.ts";
import { createRuntimeApp, createRuntimeHandler } from "../routing/runtime.ts";
import { buildRuntimeApp } from "./built-app.ts";
import { createStaticResolver } from "./static-files.ts";

export interface StartServerOptions {
  host?: string | undefined;
  lifecycle?: Lifecycle | undefined;
  port?: number | undefined;
}

export interface RuntimeServer {
  close(): Promise<void>;
  port: number;
  shutdown(): Promise<void>;
  readonly shuttingDown: boolean;
}

interface SocketTransport {
  close(): void;
  onClose(handler: () => void): void;
  onMessage(handler: (text: string) => void): void;
  send(text: string): void;
}

function xorByte(left: number, right: number): number {
  let result = 0,
    place = 1;
  for (let bit = 0; bit < 8; bit += 1) {
    if (Math.floor(left / place) % 2 !== Math.floor(right / place) % 2) {
      result += place;
    }
    place *= 2;
  }
  return result;
}

function frameHeader(length: number): Buffer {
  if (length < 126) {
    return Buffer.from([0x81, length]);
  }
  if (length < 65_536) {
    return Buffer.from([0x81, 126, Math.floor(length / 256), length % 256]);
  }
  return Buffer.concat([
    Buffer.from([0x81, 127]),
    Buffer.from(
      Array.from({ length: 8 }, (_, index) => Math.floor(length / 256 ** (7 - index)) % 256),
    ),
  ]);
}

function socketTransport(socket: Duplex, head: Buffer): SocketTransport {
  const messageHandlers: ((text: string) => void)[] = [],
    closeHandlers: (() => void)[] = [];
  let buffer = head;
  const emit = (payload: Buffer): void => {
    for (const handler of messageHandlers) {
      handler(payload.toString("utf8"));
    }
  };
  const drain = (): void => {
    for (;;) {
      if (buffer.length < 2) {
        return;
      }
      const opcode = (buffer[0] as number) % 16,
        masked = (buffer[1] as number) >= 128;
      let length = (buffer[1] as number) % 128,
        offset = 2;
      if (length === 126) {
        if (buffer.length < offset + 2) {
          return;
        }
        length = buffer.readUInt16BE(offset);
        offset += 2;
      } else if (length === 127) {
        if (buffer.length < offset + 8) {
          return;
        }
        length = Number(buffer.readBigUInt64BE(offset));
        offset += 8;
      }
      const mask = masked ? buffer.subarray(offset, offset + 4) : undefined;
      if (masked) {
        offset += 4;
      }
      if (buffer.length < offset + length) {
        return;
      }
      const payload = Buffer.from(buffer.subarray(offset, offset + length));
      if (mask !== undefined) {
        for (let index = 0; index < payload.length; index += 1) {
          payload[index] = xorByte(payload[index] as number, mask[index % 4] as number);
        }
      }
      buffer = buffer.subarray(offset + length);
      if (opcode === 8) {
        socket.end();
        for (const handler of closeHandlers) {
          handler();
        }
        return;
      }
      if (opcode === 1 || opcode === 2) {
        emit(payload);
      }
    }
  };
  socket.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    drain();
  });
  socket.on("close", () => {
    for (const handler of closeHandlers) {
      handler();
    }
  });
  if (buffer.length > 0) {
    queueMicrotask(drain);
  }
  return {
    close(): void {
      socket.end();
    },
    onClose(handler): void {
      closeHandlers.push(handler);
    },
    onMessage(handler): void {
      messageHandlers.push(handler);
    },
    send(text): void {
      const payload = Buffer.from(text, "utf8");
      socket.write(Buffer.concat([frameHeader(payload.length), payload]));
    },
  };
}

async function toRequest(req: IncomingMessage, host: string): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item);
      }
    } else {
      headers.set(name, value as string);
    }
  }
  const method = req.method as string,
    url = `http://${req.headers.host ?? host}${req.url as string}`;
  if (method === "GET" || method === "HEAD") {
    return new Request(url, { headers, method });
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return new Request(url, { body: Buffer.concat(chunks), headers, method });
}

async function sendResponse(res: ServerResponse, response: Response): Promise<void> {
  const reader = response.body?.getReader();
  const first = reader === undefined ? undefined : await reader.read();
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of response.headers) {
    headers[name] = value;
  }
  const setCookies = response.headers.getSetCookie();
  if (setCookies.length > 0) {
    headers["set-cookie"] = setCookies;
  }
  res.writeHead(response.status, headers);
  if (reader === undefined || first === undefined) {
    res.end();
    return;
  }
  try {
    let step = first;
    while (!step.done) {
      res.write(step.value);
      step = await reader.read();
    }
  } catch {
    res.end();
  }
  res.end();
}

type BuiltApp = Awaited<ReturnType<typeof buildRuntimeApp>>;

interface JobRunner {
  stop(): void;
}

function structuralJobRunner(jobs: AnyJobsDeclaration, getCtx: () => Promise<unknown>): JobRunner {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let stopped = false;
  const runSchedule = async (
    schedule: AnyJobsDeclaration["schedules"][number],
    next: Date,
  ): Promise<void> => {
    try {
      const ctx = (await getCtx()) as {
        jobQueue?: { enqueue(name: string, payload: unknown): Promise<unknown> };
      };
      await (schedule.delivery === "enqueue" && ctx.jobQueue !== undefined
        ? ctx.jobQueue.enqueue(schedule.job, schedule.payload)
        : jobs.run(ctx as never, schedule.job, schedule.payload));
    } finally {
      arm(schedule, next);
    }
  };
  const arm = (schedule: AnyJobsDeclaration["schedules"][number], from: Date): void => {
    if (stopped) {
      return;
    }
    const next = nextCronTime(schedule.cron, from),
      delay = Math.min(Math.max(0, next.getTime() - Date.now()), 2_147_483_647),
      timer = setTimeout(() => {
        timers.delete(timer);
        fireAndForget(runSchedule(schedule, next));
      }, delay);
    timer.unref();
    timers.add(timer);
  };
  for (const schedule of jobs.schedules) {
    arm(schedule, new Date());
  }
  return {
    stop(): void {
      stopped = true;
      for (const timer of timers) {
        clearTimeout(timer);
      }
    },
  };
}

function startJobs(app: BuiltApp): JobRunner | null {
  const { jobs } = app.entry;
  if (jobs === undefined || jobs === null || jobs.schedules.length === 0) {
    return null;
  }
  const { getCtx } = app.entry;
  if (getCtx === undefined) {
    throw new Error("this server cannot provide the app ctx for background jobs");
  }
  return Reflect.get(jobs, Symbol.for("kamski.jobsDeclaration")) === true
    ? startJobSchedules({ ctx: getCtx, jobs })
    : structuralJobRunner(jobs, getCtx);
}

type HttpHandler = (request: Request) => Promise<Response>;

async function handleHttp(args: {
  app: BuiltApp;
  handler: HttpHandler;
  host: string;
  req: IncomingMessage;
  res: ServerResponse;
}): Promise<void> {
  const { app, handler, host, req, res } = args;
  try {
    const request = await toRequest(req, host),
      header = app.config.trustedClientIpHeader,
      fromHeader =
        header === undefined ? undefined : clientIpFromHeaderValue(request.headers.get(header)),
      ip = fromHeader ?? normalizeClientIp(req.socket.remoteAddress as string);
    setClientIp(request, ip as string);
    await sendResponse(res, await handler(request));
  } catch {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end("internal error");
  }
}

async function handleUpgrade(args: {
  app: BuiltApp;
  head: Buffer;
  host: string;
  req: IncomingMessage;
  socket: Duplex;
}): Promise<void> {
  const { app, head, host, req, socket } = args,
    { executeSocket } = app.entry;
  if (executeSocket === undefined) {
    socket.destroy();
    return;
  }
  const key = req.headers["sec-websocket-key"];
  if (typeof key !== "string") {
    socket.destroy();
    return;
  }
  const accept = createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n"),
  );
  const request = await toRequest(req, host),
    handled = await executeSocket(request, socketTransport(socket, head));
  if (!handled) {
    socket.destroy();
  }
}

export async function startServer(
  root: string,
  options: StartServerOptions = {},
): Promise<RuntimeServer> {
  const app = await buildRuntimeApp(root),
    runtimeApp = createRuntimeApp({
      config: app.config,
      entry: app.entry,
      feedPaths: app.feedPaths,
      hasError: app.hasError,
      hasNotfound: app.hasNotfound,
      ogImageRenderer: app.ogImageRenderer,
      pages: app.pages,
      stylesheets: app.stylesheets,
    }),
    staticResolver = createStaticResolver(join(root, app.config.outDir), undefined, {
      csp: staticContentSecurityPolicy(app.config.csp),
      rules: app.staticHeaderRules,
    }),
    handler = createRuntimeHandler(runtimeApp, staticResolver),
    host = options.host ?? "127.0.0.1",
    runner = startJobs(app);
  const server = createServer((req, res) => {
    fireAndForget(handleHttp({ app, handler, host, req, res }));
  });
  server.on("upgrade", (req, socket, head) => {
    fireAndForget(handleUpgrade({ app, head, host, req, socket }));
  });
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once("error", rejectPromise);
    server.listen(options.port ?? 3000, host, resolvePromise);
  });
  const { port } = server.address() as { port: number };
  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    runner?.stop();
    const drain = app.entry.drainJobs;
    if (drain !== undefined) {
      const timeoutMs =
        options.lifecycle?.drainTimeoutMs ?? app.entry.lifecycle?.drainTimeoutMs ?? 10_000;
      await Promise.race([
        drain().catch((): void => undefined),
        new Promise<void>((resolvePromise) => {
          setTimeout(resolvePromise, timeoutMs);
        }),
      ]);
    }
    await new Promise<void>((resolvePromise) => {
      server.close(() => {
        resolvePromise();
      });
      server.closeAllConnections();
    });
  };
  return {
    close: shutdown,
    port,
    shutdown,
    get shuttingDown(): boolean {
      return shuttingDown;
    },
  };
}

export type RunningServer = RuntimeServer;
