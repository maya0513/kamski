import type { IncomingMessage } from "node:http";
import type { UpgradeSocket } from "../src/server/websocket.ts";

export function fakeSocket(): {
  socket: UpgradeSocket;
  written: (string | Buffer)[];
  emit(event: string, chunk?: Buffer): void;
  ended(): boolean;
  destroyed(): boolean;
} {
  const written: (string | Buffer)[] = [];
  const listeners = new Map<string, ((chunk: Buffer) => void)[]>();
  let ended = false;
  let destroyed = false;
  return {
    destroyed: () => destroyed,
    emit(event, chunk = Buffer.alloc(0)): void {
      for (const listener of listeners.get(event) ?? []) {
        listener(chunk);
      }
    },
    ended: () => ended,
    socket: {
      destroy(): void {
        destroyed = true;
      },
      end(): void {
        ended = true;
      },
      on(event: string, listener: (chunk: Buffer) => void): void {
        listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      },
      write(data: string | Buffer): boolean {
        written.push(data);
        return true;
      },
    },
    written,
  };
}

export function request(key?: string): IncomingMessage {
  return {
    headers: key === undefined ? {} : { "sec-websocket-key": key },
  } as unknown as IncomingMessage;
}

function xor(left: number, right: number): number {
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

export function clientFrame(opcode: number, payload: Buffer, fin = true): Buffer {
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = Buffer.from(payload);
  for (let index = 0; index < masked.length; index += 1) {
    masked[index] = xor(masked.readUInt8(index), mask.readUInt8(index % 4));
  }
  const first = (fin ? 128 : 0) + opcode;
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([first, 128 + payload.length]), mask, masked]);
  }
  if (payload.length <= 65_535) {
    const header = Buffer.alloc(4);
    header[0] = first;
    header[1] = 128 + 126;
    header.writeUInt16BE(payload.length, 2);
    return Buffer.concat([header, mask, masked]);
  }
  const header = Buffer.alloc(10);
  header[0] = first;
  header[1] = 128 + 127;
  header.writeBigUInt64BE(BigInt(payload.length), 2);
  return Buffer.concat([header, mask, masked]);
}
