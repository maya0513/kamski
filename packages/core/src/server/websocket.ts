import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
export interface UpgradeSocket {
  write(data: string | Buffer): boolean;
  end(): void;
  destroy(): void;
  on(event: "data", listener: (chunk: Buffer) => void): void;
  on(event: "close" | "error", listener: () => void): void;
}

import type { SocketTransport } from "../outputs.ts";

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

export function acceptWebSocket(
  req: IncomingMessage,
  socket: UpgradeSocket,
  head: Buffer,
): WebSocketTransport | null {
  const key = req.headers["sec-websocket-key"];
  if (typeof key !== "string" || key === "") {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return null;
  }
  const accept = createHash("sha1").update(`${key}${GUID}`).digest("base64");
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
  let buffer = head;
  let closed = false;
  let fragments: Buffer[] = [];
  let fragmentBytes = 0;
  const messageListeners: ((text: string) => void)[] = [];
  const closeListeners: (() => void)[] = [];
  const finish = (): void => {
    if (!closed) {
      closed = true;
      for (const listener of closeListeners) {
        listener();
      }
    }
  };
  const transport: WebSocketTransport = {
    close(code = 1000, reason = ""): void {
      if (closed) {
        return;
      }
      const reasonBytes = Buffer.from(reason.slice(0, 60), "utf8");
      const payload = Buffer.alloc(2 + reasonBytes.length);
      payload.writeUInt16BE(code, 0);
      reasonBytes.copy(payload, 2);
      socket.write(encodeFrame(8, payload));
      socket.end();
      finish();
    },
    onClose(listener): void {
      closeListeners.push(listener);
    },
    onMessage(listener): void {
      messageListeners.push(listener);
    },
    send(text): void {
      if (!closed) {
        socket.write(encodeFrame(1, Buffer.from(text, "utf8")));
      }
    },
  };
  const handleFrame = (frame: Frame): void => {
    if (frame.opcode === 9) {
      socket.write(encodeFrame(10, frame.payload));
      return;
    }
    if (frame.opcode === 8) {
      transport.close(1000);
      return;
    }
    if (frame.opcode === 1 || frame.opcode === 0) {
      fragments.push(frame.payload);
      fragmentBytes += frame.payload.length;
      if (fragmentBytes > MAX_MESSAGE_BYTES) {
        transport.close(1009, "message too large");
        return;
      }
      if (frame.fin) {
        const text = Buffer.concat(fragments).toString("utf8");
        fragments = [];
        fragmentBytes = 0;
        for (const listener of messageListeners) {
          listener(text);
        }
      }
      return;
    }
    transport.close(1003, "text messages only");
  };
  const drain = (): void => {
    for (;;) {
      const frame = parseFrame(buffer);
      if (frame === null) {
        return;
      }
      if (frame === "invalid") {
        transport.close(1002, "protocol error");
        return;
      }
      buffer = frame.rest;
      handleFrame(frame);
      if (closed) {
        return;
      }
    }
  };
  socket.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    drain();
  });
  socket.on("close", finish);
  socket.on("error", finish);
  if (buffer.length > 0) {
    drain();
  }
  return transport;
}
