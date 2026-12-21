import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
export interface UpgradeSocket {
  write(data: string | Buffer): boolean;
  end(): void;
  destroy(): void;
  on(event: "data", listener: (chunk: Buffer) => void): void;
  on(event: "close" | "error", listener: () => void): void;
}

import { isHttpToken } from "../http-token.ts";
import {
  createFrameReader,
  encodeFrame,
  MAX_MESSAGE_BYTES,
  type Frame,
  type FrameReader,
} from "./websocket-frame.ts";
import type { SocketTransport, SocketUpgradeHeaders, SocketUpgradeResult } from "../outputs.ts";

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export type WebSocketTransport = SocketTransport;

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export interface PendingWebSocket {
  transport: WebSocketTransport;
  accept(headers?: SocketUpgradeHeaders): void;
  reject(response: Response): Promise<void>;
}

const UPGRADE_OWNED_HEADERS: ReadonlySet<string> = new Set([
  "connection",
  "sec-websocket-accept",
  "sec-websocket-protocol",
  "upgrade",
]);

const UNSAFE_HEADER_VALUE = /[\r\n\0]/u;

function upgradeHeaderLines(headers: SocketUpgradeHeaders | undefined): string[] {
  const lines: string[] = [];
  for (const [name, value] of Object.entries(headers?.headers ?? {})) {
    if (
      !isHttpToken(name) ||
      UPGRADE_OWNED_HEADERS.has(name.toLowerCase()) ||
      UNSAFE_HEADER_VALUE.test(value)
    ) {
      throw new Error(
        `websocket upgrade header "${name}" is owned by the upgrade or carries an unsafe value`,
      );
    }
    lines.push(`${name}: ${value}`);
  }
  for (const setCookie of headers?.setCookies ?? []) {
    if (UNSAFE_HEADER_VALUE.test(setCookie)) {
      throw new Error("websocket upgrade set-cookie carries an unsafe value");
    }
    lines.push(`Set-Cookie: ${setCookie}`);
  }
  return lines;
}

interface PendingState {
  acceptKey: string;
  reader: FrameReader;
  closed: boolean;
  closeListeners: (() => void)[];
  fragmentBytes: number;
  fragments: Buffer[];
  inFragment: boolean;
  messageListeners: ((text: string) => void)[];
  open: boolean;
  peerClosed: boolean;
  queued: Buffer[];
  settled: boolean;
  socket: UpgradeSocket;
}

function finishPending(state: PendingState): void {
  if (!state.closed) {
    state.closed = true;
    for (const listener of state.closeListeners) {
      listener();
    }
  }
}

function pendingTransport(state: PendingState): WebSocketTransport {
  return {
    close(code = 1000, reason = ""): void {
      if (state.closed) {
        return;
      }
      const reasonBytes = Buffer.from(reason.slice(0, 60), "utf8");
      const payload = Buffer.alloc(2 + reasonBytes.length);
      payload.writeUInt16BE(code, 0);
      reasonBytes.copy(payload, 2);
      if (state.open) {
        state.socket.write(encodeFrame(8, payload));
        state.socket.end();
      } else {
        state.queued.push(encodeFrame(8, payload));
      }
      finishPending(state);
    },
    onClose(listener): void {
      state.closeListeners.push(listener);
    },
    onMessage(listener): void {
      state.messageListeners.push(listener);
    },
    send(text): void {
      if (state.closed) {
        return;
      }
      if (state.open) {
        state.socket.write(encodeFrame(1, Buffer.from(text, "utf8")));
      } else {
        state.queued.push(encodeFrame(1, Buffer.from(text, "utf8")));
      }
    },
  };
}

function deliverMessage(state: PendingState, transport: WebSocketTransport): void {
  const bytes = Buffer.concat(state.fragments);
  state.fragments = [];
  state.fragmentBytes = 0;
  state.inFragment = false;
  const decoded = ((): string | null => {
    try {
      return utf8Decoder.decode(bytes);
    } catch {
      return null;
    }
  })();
  if (decoded === null) {
    transport.close(1007, "message is not valid UTF-8");
    return;
  }
  const text = decoded;
  for (const listener of state.messageListeners) {
    listener(text);
  }
}

function handlePendingFrame(
  state: PendingState,
  transport: WebSocketTransport,
  frame: Frame,
): void {
  if (frame.opcode === 9) {
    state.socket.write(encodeFrame(10, frame.payload));
    return;
  }
  if (frame.opcode === 10) {
    return;
  }
  if (frame.opcode === 8) {
    if (frame.payload.length === 1) {
      transport.close(1002, "protocol error");
      return;
    }
    transport.close(1000);
    return;
  }
  if (frame.opcode === 2) {
    transport.close(
      state.inFragment ? 1002 : 1003,
      state.inFragment ? "protocol error" : "text messages only",
    );
    return;
  }
  if (frame.opcode === 1 && state.inFragment) {
    transport.close(1002, "protocol error");
    return;
  }
  if (frame.opcode === 0 && !state.inFragment) {
    transport.close(1002, "protocol error");
    return;
  }
  state.fragments.push(frame.payload);
  state.fragmentBytes += frame.payload.length;
  if (state.fragmentBytes > MAX_MESSAGE_BYTES) {
    transport.close(1009, "message too large");
    return;
  }
  if (frame.fin) {
    deliverMessage(state, transport);
  } else {
    state.inFragment = true;
  }
}

function drainPending(state: PendingState, transport: WebSocketTransport): void {
  for (;;) {
    const read = state.reader.read();
    if (read.kind === "incomplete") {
      return;
    }
    if (read.kind === "invalid") {
      transport.close(read.code, read.reason);
      return;
    }
    handlePendingFrame(state, transport, read.frame);
    if (state.closed) {
      return;
    }
  }
}

function acceptPending(
  state: PendingState,
  transport: WebSocketTransport,
  headers?: SocketUpgradeHeaders,
): void {
  if (state.settled) {
    return;
  }
  const lines = upgradeHeaderLines(headers);
  state.settled = true;
  if (state.peerClosed) {
    state.queued.length = 0;
    return;
  }
  state.socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${state.acceptKey}`,
      ...lines,
      "",
      "",
    ].join("\r\n"),
  );
  state.open = true;
  for (const frame of state.queued.splice(0)) {
    state.socket.write(frame);
  }
  if (state.closed) {
    state.socket.end();
    return;
  }
  if (state.reader.buffered > 0) {
    drainPending(state, transport);
  }
}

async function rejectPending(state: PendingState, response: Response): Promise<void> {
  if (state.settled) {
    return;
  }
  state.settled = true;
  state.queued.length = 0;
  if (state.peerClosed) {
    return;
  }
  const body = await response.text();
  const lines = [
    `HTTP/1.1 ${response.status} ${response.statusText.replaceAll(/[\r\n]/gu, "")}`.trimEnd(),
  ];
  for (const [name, value] of response.headers) {
    if (!["connection", "content-length", "set-cookie", "transfer-encoding"].includes(name)) {
      lines.push(`${name}: ${value}`);
    }
  }
  for (const setCookie of response.headers.getSetCookie()) {
    lines.push(`Set-Cookie: ${setCookie}`);
  }
  lines.push(`Content-Length: ${Buffer.byteLength(body)}`, "Connection: close", "", body);
  state.socket.write(lines.join("\r\n"));
  state.socket.end();
  finishPending(state);
}

export function prepareWebSocket(
  req: IncomingMessage,
  socket: UpgradeSocket,
  head: Buffer,
): PendingWebSocket | null {
  const key = req.headers["sec-websocket-key"];
  if (typeof key !== "string" || key === "") {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return null;
  }
  const reader = createFrameReader();
  reader.push(head);
  const state: PendingState = {
    acceptKey: createHash("sha1").update(`${key}${GUID}`).digest("base64"),
    reader,
    closed: false,
    closeListeners: [],
    fragmentBytes: 0,
    fragments: [],
    inFragment: false,
    messageListeners: [],
    open: false,
    peerClosed: false,
    queued: [],
    settled: false,
    socket,
  };
  const transport = pendingTransport(state);
  socket.on("data", (chunk: Buffer) => {
    if (state.closed || state.peerClosed) {
      return;
    }
    state.reader.push(chunk);
    if (state.open) {
      drainPending(state, transport);
    } else if (state.reader.buffered > MAX_MESSAGE_BYTES + 14) {
      state.socket.destroy();
      finishPending(state);
    }
  });
  const peerFinish = (): void => {
    state.peerClosed = true;
    finishPending(state);
  };
  socket.on("close", peerFinish);
  socket.on("error", peerFinish);
  return {
    accept: (headers?: SocketUpgradeHeaders): void => {
      acceptPending(state, transport, headers);
    },
    reject: async (response: Response): Promise<void> => {
      await rejectPending(state, response);
    },
    transport,
  };
}

export function acceptWebSocket(
  req: IncomingMessage,
  socket: UpgradeSocket,
  head: Buffer,
): WebSocketTransport | null {
  const pending = prepareWebSocket(req, socket, head);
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
    await pending.reject(Response.json({ error: "upgrade_required" }, { status: 426 }));
    return;
  }
  if ("accepted" in result) {
    pending.accept(result);
    return;
  }
  await pending.reject(result.response);
}
