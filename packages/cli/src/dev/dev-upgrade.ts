import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { DevContext } from "./dev-context.ts";

interface SocketTransport {
  close(): void;
  onClose(handler: () => void): void;
  onMessage(handler: (text: string) => void): void;
  send(text: string): void;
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
  const messageHandlers: ((text: string) => void)[] = [];
  const closeHandlers: (() => void)[] = [];
  let buffer = head;
  const drain = (): void => {
    for (;;) {
      if (buffer.length < 2) {
        break;
      }
      const opcode = (buffer[0] as number) % 16;
      const masked = (buffer[1] as number) >= 128;
      let length = (buffer[1] as number) % 128;
      let offset = 2;
      if (length === 126) {
        if (buffer.length < offset + 2) {
          break;
        }
        length = buffer.readUInt16BE(offset);
        offset += 2;
      } else if (length === 127) {
        if (buffer.length < offset + 8) {
          break;
        }
        length = Number(buffer.readBigUInt64BE(offset));
        offset += 8;
      }
      const mask = masked ? buffer.subarray(offset, offset + 4) : undefined;
      if (masked) {
        offset += 4;
      }
      if (buffer.length < offset + length) {
        break;
      }
      const payload = Buffer.from(buffer.subarray(offset, offset + length));
      if (mask !== undefined) {
        for (let index = 0; index < payload.length; index += 1) {
          const current = payload[index] as number;
          payload[index] = current ^ (mask[index % 4] as number);
        }
      }
      buffer = buffer.subarray(offset + length);
      if (opcode === 8) {
        socket.end();
        for (const handler of closeHandlers) {
          handler();
        }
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

function reject(socket: Duplex, status: number, body: string): void {
  socket.write(
    `HTTP/1.1 ${status} ${status === 404 ? "Not Found" : "Internal Server Error"}\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`,
  );
  socket.end();
}

export async function handleDevUpgrade(args: {
  ctx: DevContext;
  head: Buffer;
  req: IncomingMessage;
  socket: Duplex;
}): Promise<void> {
  const protocol = args.req.headers["sec-websocket-protocol"];
  if (
    typeof protocol === "string" &&
    protocol
      .split(",")
      .map((part) => part.trim())
      .includes("vite-hmr")
  ) {
    return;
  }
  if (!("state" in args.ctx.status)) {
    reject(args.socket, 500, "dev server is not built");
    return;
  }
  const { executeSocket } = args.ctx.status.state.module;
  if (executeSocket === undefined) {
    reject(args.socket, 404, "not found");
    return;
  }
  const key = args.req.headers["sec-websocket-key"];
  if (typeof key !== "string") {
    reject(args.socket, 404, "not found");
    return;
  }
  const accept = createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  args.socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n"),
  );
  const host = args.req.headers.host ?? "localhost";
  const request = new Request(`http://${host}${args.req.url ?? "/"}`, {
    headers: Object.entries(args.req.headers).flatMap(([name, value]) =>
      value === undefined
        ? []
        : [[name, Array.isArray(value) ? value.join(", ") : value] as [string, string]],
    ),
    method: args.req.method ?? "GET",
  });
  const handled = await executeSocket(request, socketTransport(args.socket, args.head));
  if (!handled) {
    args.socket.destroy();
  }
}
