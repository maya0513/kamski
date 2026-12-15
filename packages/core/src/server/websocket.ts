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
import type { SocketTransport, SocketUpgradeHeaders, SocketUpgradeResult } from "../outputs.ts";

export type WebSocketTransport = SocketTransport;

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_MESSAGE_BYTES = 1_048_576;

function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const first = 128 + opcode;
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([first, payload.length]), payload]);
  }
  if (payload.length <= 65_535) {
    const header = Buffer.alloc(4);
    header[0] = first;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
    return Buffer.concat([header, payload]);
  }
  const header = Buffer.alloc(10);
  header[0] = first;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(payload.length), 2);
  return Buffer.concat([header, payload]);
}

function xorByte(left: number, right: number): number {
  let result = 0;
  let place = 1;
  let a = left;
  let b = right;
  for (let bit = 0; bit < 8; bit += 1) {
    if (a % 2 !== b % 2) {
      result += place;
    }
    a = Math.floor(a / 2);
    b = Math.floor(b / 2);
    place *= 2;
  }
  return result;
}

interface Frame {
  fin: boolean;
  opcode: number;
  payload: Buffer;
  rest: Buffer;
}

function parseFrame(buffer: Buffer): Frame | null | "invalid" {
  if (buffer.length < 2) {
    return null;
  }
  const first = buffer.readUInt8(0);
  const second = buffer.readUInt8(1);
  const fin = first >= 128;
  const opcode = first % 16;
  const masked = second >= 128;
  let length = second % 128;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < offset + 2) {
      return null;
    }
    length = buffer.readUInt16BE(offset);
    offset += 2;
  } else if (length === 127) {
    if (buffer.length < offset + 8) {
      return null;
    }
    const wide = buffer.readBigUInt64BE(offset);
    if (wide > BigInt(MAX_MESSAGE_BYTES)) {
      return "invalid";
    }
    length = Number(wide);
    offset += 8;
  }
  if (!masked) {
    return "invalid";
  }
  if (buffer.length < offset + 4 + length) {
    return null;
  }
  const mask = buffer.subarray(offset, offset + 4);
  const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length));
  for (let index = 0; index < payload.length; index += 1) {
    payload[index] = xorByte(payload.readUInt8(index), mask.readUInt8(index % 4));
  }
  return { fin, opcode, payload, rest: buffer.subarray(offset + 4 + length) };
}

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
  buffer: Buffer;
  closed: boolean;
  closeListeners: (() => void)[];
  fragmentBytes: number;
  fragments: Buffer[];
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

function handlePendingFrame(
  state: PendingState,
  transport: WebSocketTransport,
  frame: Frame,
): void {
  if (frame.opcode === 9) {
    state.socket.write(encodeFrame(10, frame.payload));
    return;
  }
  if (frame.opcode === 8) {
    transport.close(1000);
    return;
  }
  if (frame.opcode === 1 || frame.opcode === 0) {
    state.fragments.push(frame.payload);
    state.fragmentBytes += frame.payload.length;
    if (state.fragmentBytes > MAX_MESSAGE_BYTES) {
      transport.close(1009, "message too large");
      return;
    }
    if (frame.fin) {
      const text = Buffer.concat(state.fragments).toString("utf8");
      state.fragments = [];
      state.fragmentBytes = 0;
      for (const listener of state.messageListeners) {
        listener(text);
      }
    }
    return;
  }
  transport.close(1003, "text messages only");
}

function drainPending(state: PendingState, transport: WebSocketTransport): void {
  for (;;) {
    const frame = parseFrame(state.buffer);
    if (frame === null) {
      return;
    }
    if (frame === "invalid") {
      transport.close(1002, "protocol error");
      return;
    }
    state.buffer = frame.rest;
    handlePendingFrame(state, transport, frame);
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
  if (state.buffer.length > 0) {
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
  const state: PendingState = {
    acceptKey: createHash("sha1").update(`${key}${GUID}`).digest("base64"),
    buffer: head,
    closed: false,
    closeListeners: [],
    fragmentBytes: 0,
    fragments: [],
    messageListeners: [],
    open: false,
    peerClosed: false,
    queued: [],
    settled: false,
    socket,
  };
  const transport = pendingTransport(state);
  socket.on("data", (chunk: Buffer) => {
    state.buffer = Buffer.concat([state.buffer, chunk]);
    if (state.open) {
      drainPending(state, transport);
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
