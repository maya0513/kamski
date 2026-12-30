import { encodeFrame, MAX_MESSAGE_BYTES, parseFrame } from "./websocket-frame.ts";
import type { UpgradeSocket } from "./websocket.ts";

export interface WsState {
  buffer: Buffer;
  bufferedBytes: number;
  closeListeners: (() => void)[];
  fragmentBytes: number;
  fragments: Buffer[] | null;
  inbound: Buffer[];
  key: string;
  messageListeners: ((text: string) => void)[];
  outbound: Buffer[];
  pendingClosed: boolean;
  socket: UpgradeSocket;
  state: "closed" | "open" | "pending" | "rejected";
}

export function notifyClose(ws: WsState): void {
  for (const listener of ws.closeListeners) {
    listener();
  }
}

export function writeFrame(ws: WsState, opcode: number, payload: Buffer): void {
  if (ws.state === "pending") {
    ws.outbound.push(encodeFrame(opcode, payload));
    return;
  }
  ws.socket.write(encodeFrame(opcode, payload));
}

function fail(ws: WsState, closeCode = 1002): void {
  ws.state = "closed";
  const payload = Buffer.alloc(2);
  payload.writeUInt16BE(closeCode, 0);
  ws.socket.write(encodeFrame(8, payload));
  ws.socket.end();
  notifyClose(ws);
}

function validCloseCode(code: number): boolean {
  return (
    (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) ||
    (code >= 3000 && code <= 4999)
  );
}

function decodeText(payload: Buffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(payload);
  } catch {
    return null;
  }
}

function deliver(ws: WsState, payload: Buffer): void {
  const text = decodeText(payload);
  if (text === null) {
    fail(ws, 1007);
    return;
  }
  for (const listener of ws.messageListeners) {
    listener(text);
  }
}

function handleTextFrame(ws: WsState, fin: boolean, payload: Buffer): void {
  if (ws.fragments !== null) {
    fail(ws);
    return;
  }
  if (fin) {
    deliver(ws, payload);
    return;
  }
  ws.fragments = [payload];
  ws.fragmentBytes = payload.length;
}

function handleContinuation(ws: WsState, fin: boolean, payload: Buffer): void {
  if (ws.fragments === null) {
    fail(ws);
    return;
  }
  ws.fragments.push(payload);
  ws.fragmentBytes += payload.length;
  if (ws.fragmentBytes > MAX_MESSAGE_BYTES) {
    fail(ws, 1009);
    return;
  }
  if (fin) {
    const whole = Buffer.concat(ws.fragments);
    ws.fragments = null;
    ws.fragmentBytes = 0;
    deliver(ws, whole);
  }
}

function handleFrame(ws: WsState, frame: { fin: boolean; opcode: number; payload: Buffer }): void {
  const { fin, opcode, payload } = frame;
  if (opcode === 9) {
    writeFrame(ws, 10, payload);
    return;
  }
  if (opcode === 10) {
    return;
  }
  if (opcode === 8) {
    if (payload.length === 1) {
      fail(ws);
      return;
    }
    if (payload.length >= 2 && !validCloseCode(payload.readUInt16BE(0))) {
      fail(ws);
      return;
    }
    if (payload.length > 2 && decodeText(payload.subarray(2)) === null) {
      fail(ws, 1007);
      return;
    }
    writeFrame(ws, 8, payload);
    ws.state = "closed";
    ws.socket.end();
    notifyClose(ws);
    return;
  }
  if (opcode === 2) {
    fail(ws, 1003);
    return;
  }
  if (opcode === 1) {
    handleTextFrame(ws, fin, payload);
    return;
  }
  handleContinuation(ws, fin, payload);
}

export function drainBuffer(ws: WsState): void {
  if (ws.state !== "open" || ws.buffer.length === 0) {
    return;
  }
  const parsed = parseFrame(ws.buffer);
  if (parsed.kind === "incomplete") {
    return;
  }
  if (parsed.kind === "error") {
    fail(ws, parsed.closeCode);
    return;
  }
  ws.buffer = Buffer.from(parsed.frame.rest);
  handleFrame(ws, parsed.frame);
  drainBuffer(ws);
}

export function onData(ws: WsState, chunk: Buffer): void {
  if (ws.state === "pending") {
    ws.bufferedBytes += chunk.length;
    if (ws.bufferedBytes > MAX_MESSAGE_BYTES) {
      ws.state = "closed";
      ws.socket.destroy();
      notifyClose(ws);
      return;
    }
    ws.inbound.push(chunk);
    return;
  }
  if (ws.state !== "open") {
    return;
  }
  ws.buffer = Buffer.concat([ws.buffer, chunk]);
  drainBuffer(ws);
}

export function peerGone(ws: WsState): void {
  if (ws.state === "pending" || ws.state === "open") {
    ws.state = "closed";
    notifyClose(ws);
  }
}
