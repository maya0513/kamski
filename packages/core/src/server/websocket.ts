import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import {
  drainBuffer,
  notifyClose,
  onData,
  peerGone,
  writeFrame,
  type WsState,
} from "./websocket-dispatch.ts";

export interface UpgradeSocket {
  destroy(): void;
  end(): void;
  on(event: string, listener: (chunk: Buffer) => void): void;
  write(data: string | Buffer): boolean;
}

export interface SocketTransport {
  close(code?: number, reason?: string): void;
  onClose(listener: () => void): void;
  onMessage(listener: (text: string) => void): void;
  send(text: string): void;
}

export interface SocketUpgradeHeaders {
  headers: Record<string, string>;
  setCookies: string[];
}

export type SocketUpgradeResult =
  | null
  | { accepted: true; headers: Record<string, string>; setCookies: string[] }
  | { response: Response };

export interface PendingWebSocket {
  accept(headers?: SocketUpgradeHeaders): void;
  reject(response: Response): Promise<void>;
  transport: SocketTransport;
}

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const RESERVED_HEADERS = new Set([
  "connection",
  "sec-websocket-accept",
  "sec-websocket-extensions",
  "sec-websocket-protocol",
  "upgrade",
]);
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;

function acceptKey(key: string): string {
  return createHash("sha1")
    .update(key + GUID)
    .digest("base64");
}

function assertUpgradeHeaders(declared: SocketUpgradeHeaders): void {
  for (const [name, value] of Object.entries(declared.headers)) {
    if (
      !HEADER_NAME.test(name) ||
      RESERVED_HEADERS.has(name.toLowerCase()) ||
      /[\r\n]/u.test(value)
    ) {
      throw new Error(`websocket upgrade header "${name}" is not a safe response header`);
    }
  }
  for (const cookie of declared.setCookies) {
    if (/[\r\n]/u.test(cookie)) {
      throw new Error("websocket upgrade set-cookie header is not safe");
    }
  }
}

function transportOf(ws: WsState): SocketTransport {
  return {
    close: (code = 1000, reason = ""): void => {
      if (ws.state === "closed" || ws.state === "rejected") {
        return;
      }
      const reasonBytes = Buffer.from(reason, "utf8");
      const payload = Buffer.alloc(2 + reasonBytes.length);
      payload.writeUInt16BE(code, 0);
      reasonBytes.copy(payload, 2);
      writeFrame(ws, 8, payload);
      if (ws.state === "open") {
        ws.state = "closed";
        ws.socket.end();
        notifyClose(ws);
      } else {
        ws.pendingClosed = true;
      }
    },
    onClose: (listener): void => {
      ws.closeListeners.push(listener);
    },
    onMessage: (listener): void => {
      ws.messageListeners.push(listener);
    },
    send: (text): void => {
      if (ws.state === "closed" || ws.state === "rejected" || ws.pendingClosed) {
        return;
      }
      writeFrame(ws, 1, Buffer.from(text, "utf8"));
    },
  };
}

function acceptWs(ws: WsState, declared?: SocketUpgradeHeaders): void {
  if (ws.state !== "pending") {
    return;
  }
  const headers = declared ?? { headers: {}, setCookies: [] };
  assertUpgradeHeaders(headers);
  const lines = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${acceptKey(ws.key)}`,
  ];
  for (const [name, value] of Object.entries(headers.headers)) {
    lines.push(`${name}: ${value}`);
  }
  for (const cookie of headers.setCookies) {
    lines.push(`Set-Cookie: ${cookie}`);
  }
  ws.state = "open";
  ws.socket.write(`${lines.join("\r\n")}\r\n\r\n`);
  for (const frame of ws.outbound.splice(0)) {
    ws.socket.write(frame);
  }
  if (ws.pendingClosed) {
    ws.state = "closed";
    ws.socket.end();
    notifyClose(ws);
    return;
  }
  ws.buffer = Buffer.concat(ws.inbound.splice(0));
  drainBuffer(ws);
}

async function rejectWs(ws: WsState, response: Response): Promise<void> {
  if (ws.state !== "pending") {
    return;
  }
  ws.state = "rejected";
  const body = Buffer.from(await response.arrayBuffer());
  const lines = [
    `HTTP/1.1 ${response.status}${response.statusText === "" ? "" : ` ${response.statusText}`}`,
  ];
  for (const [name, value] of response.headers) {
    if (!["connection", "content-length", "set-cookie", "transfer-encoding"].includes(name)) {
      lines.push(`${name}: ${value}`);
    }
  }
  for (const cookie of response.headers.getSetCookie()) {
    lines.push(`Set-Cookie: ${cookie}`);
  }
  lines.push("Connection: close", `Content-Length: ${body.length}`);
  const head = Buffer.from(`${lines.join("\r\n")}\r\n\r\n`);
  ws.socket.write(Buffer.concat([head, body]));
  ws.socket.end();
  notifyClose(ws);
}

export function prepareWebSocket(
  request: IncomingMessage,
  socket: UpgradeSocket,
  head: Buffer,
): PendingWebSocket | null {
  const key = request.headers["sec-websocket-key"];
  if (typeof key !== "string" || key === "") {
    socket.destroy();
    return null;
  }
  const ws: WsState = {
    buffer: Buffer.alloc(0),
    bufferedBytes: 0,
    closeListeners: [],
    fragmentBytes: 0,
    fragments: null,
    inbound: head.length > 0 ? [head] : [],
    key,
    messageListeners: [],
    outbound: [],
    pendingClosed: false,
    socket,
    state: "pending",
  };
  socket.on("data", (chunk: Buffer) => {
    onData(ws, chunk);
  });
  socket.on("close", () => {
    peerGone(ws);
  });
  socket.on("error", () => {
    peerGone(ws);
  });
  return {
    accept: (declared?: SocketUpgradeHeaders): void => {
      acceptWs(ws, declared);
    },
    reject: async (response: Response): Promise<void> => {
      await rejectWs(ws, response);
    },
    transport: transportOf(ws),
  };
}

export function acceptWebSocket(
  request: IncomingMessage,
  socket: UpgradeSocket,
  head: Buffer,
): SocketTransport | null {
  const pending = prepareWebSocket(request, socket, head);
  if (pending === null) {
    return null;
  }
  pending.accept();
  return pending.transport;
}

export async function settleWebSocketUpgrade(
  pending: PendingWebSocket,
  result: boolean | SocketUpgradeResult,
): Promise<void> {
  if (result === true) {
    pending.accept();
    return;
  }
  if (result === false || result === null) {
    await pending.reject(
      new Response("upgrade required", {
        headers: { "content-type": "text/plain" },
        status: 426,
      }),
    );
    return;
  }
  if ("accepted" in result) {
    pending.accept({ headers: result.headers, setCookies: result.setCookies });
    return;
  }
  await pending.reject(result.response);
}
