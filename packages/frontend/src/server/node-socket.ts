import type { Duplex } from "node:stream";

export interface SocketTransport {
  close(): void;
  onClose(handler: () => void): void;
  onMessage(handler: (text: string) => void): void;
  send(text: string): void;
}

export interface PendingSocket {
  discard(): void;
  open(): void;
  transport: SocketTransport;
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
    return Buffer.from([129, length]);
  }
  if (length < 65_536) {
    return Buffer.from([129, 126, Math.floor(length / 256), length % 256]);
  }
  return Buffer.concat([
    Buffer.from([129, 127]),
    Buffer.from(
      Array.from({ length: 8 }, (_, index) => Math.floor(length / 256 ** (7 - index)) % 256),
    ),
  ]);
}

export function pendingSocket(socket: Duplex, head: Buffer): PendingSocket {
  const messageHandlers: ((text: string) => void)[] = [],
    closeHandlers: (() => void)[] = [],
    queued: Buffer[] = [];
  let buffer = head,
    open = false,
    discarded = false,
    closeQueued = false;
  const drain = (): void => {
    if (!open) {
      return;
    }
    for (;;) {
      if (buffer.length < 2) {
        return;
      }
      const opcode = buffer.readUInt8(0) % 16,
        masked = buffer.readUInt8(1) >= 128;
      let length = buffer.readUInt8(1) % 128,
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
          payload[index] = xorByte(payload.readUInt8(index), mask.readUInt8(index % 4));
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
        for (const handler of messageHandlers) {
          handler(payload.toString("utf8"));
        }
      }
    }
  };
  socket.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    drain();
  });
  socket.on("error", () => {
    discarded = true;
  });
  socket.on("close", () => {
    for (const handler of closeHandlers) {
      handler();
    }
  });
  return {
    discard(): void {
      discarded = true;
      queued.length = 0;
      closeQueued = false;
    },
    open(): void {
      open = true;
      for (const frame of queued) {
        socket.write(frame);
      }
      queued.length = 0;
      if (closeQueued) {
        socket.end();
        return;
      }
      drain();
    },
    transport: {
      close(): void {
        if (discarded) {
          return;
        }
        if (open) {
          socket.end();
        } else {
          closeQueued = true;
        }
      },
      onClose(handler): void {
        closeHandlers.push(handler);
      },
      onMessage(handler): void {
        messageHandlers.push(handler);
      },
      send(text): void {
        if (discarded) {
          return;
        }
        const payload = Buffer.from(text, "utf8"),
          frame = Buffer.concat([frameHeader(payload.length), payload]);
        if (open) {
          socket.write(frame);
        } else {
          queued.push(frame);
        }
      },
    },
  };
}

export function writeSocketUpgrade(args: {
  accept: string;
  headers: Record<string, string>;
  setCookies: string[];
  socket: Duplex;
}): void {
  const { accept, headers, setCookies, socket } = args;
  const lines = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${accept}`,
  ];
  for (const [name, value] of Object.entries(headers)) {
    lines.push(`${name}: ${value}`);
  }
  for (const cookie of setCookies) {
    lines.push(`set-cookie: ${cookie}`);
  }
  lines.push("", "");
  socket.write(lines.join("\r\n"));
}

export async function writeSocketRefusal(socket: Duplex, response: Response): Promise<void> {
  const body = await response.text(),
    lines = [`HTTP/1.1 ${response.status} ${response.statusText}`];
  for (const [name, value] of response.headers) {
    if (name !== "set-cookie" && name !== "content-length" && name !== "connection") {
      lines.push(`${name}: ${value}`);
    }
  }
  for (const cookie of response.headers.getSetCookie()) {
    lines.push(`set-cookie: ${cookie}`);
  }
  lines.push(`content-length: ${Buffer.byteLength(body)}`, "connection: close", "", body);
  socket.write(lines.join("\r\n"));
  socket.end();
}
