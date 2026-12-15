export const MAX_MESSAGE_BYTES = 1_048_576;

export interface Frame {
  fin: boolean;
  opcode: number;
  payload: Buffer;
}

export type FrameRead =
  | { kind: "frame"; frame: Frame }
  | { kind: "incomplete" }
  | { kind: "invalid"; code: number; reason: string };

export function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const first = 0x80 | opcode;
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

const INCOMPLETE: FrameRead = { kind: "incomplete" };

function invalid(code: number, reason: string): FrameRead {
  return { code, kind: "invalid", reason };
}

export class FrameReader {
  private chunks: Buffer[] = [];
  private chunkIndex = 0;
  private headOffset = 0;
  public buffered = 0;

  public push(chunk: Buffer): void {
    if (chunk.length > 0) {
      this.chunks.push(chunk);
      this.buffered += chunk.length;
    }
  }

  private peek(count: number): Buffer {
    const first = this.chunks[this.chunkIndex] as Buffer,
      available = first.length - this.headOffset;
    if (available >= count) {
      return first.subarray(this.headOffset, this.headOffset + count);
    }
    const parts: Buffer[] = [first.subarray(this.headOffset)];
    let remaining = count - available;
    for (let index = this.chunkIndex + 1; remaining > 0; index += 1) {
      const chunk = this.chunks[index] as Buffer,
        take = Math.min(remaining, chunk.length);
      parts.push(chunk.subarray(0, take));
      remaining -= take;
    }
    return Buffer.concat(parts, count);
  }

  private consume(count: number): Buffer {
    if (count === 0) {
      return Buffer.alloc(0);
    }
    const out = this.peek(count);
    let remaining = count;
    while (remaining > 0) {
      const first = this.chunks[this.chunkIndex] as Buffer,
        available = first.length - this.headOffset;
      if (available > remaining) {
        this.headOffset += remaining;
        remaining = 0;
      } else {
        remaining -= available;
        this.chunkIndex += 1;
        this.headOffset = 0;
      }
    }
    this.buffered -= count;
    if (this.chunkIndex === this.chunks.length) {
      this.chunks = [];
      this.chunkIndex = 0;
    } else if (this.chunkIndex >= 1024 && this.chunkIndex * 2 >= this.chunks.length) {
      this.chunks = this.chunks.slice(this.chunkIndex);
      this.chunkIndex = 0;
    }
    return out;
  }

  public read(): FrameRead {
    if (this.buffered < 2) {
      return INCOMPLETE;
    }
    const header = this.peek(Math.min(14, this.buffered)),
      first = header.readUInt8(0),
      second = header.readUInt8(1),
      fin = (first & 0x80) !== 0,
      opcode = first & 0x0f,
      masked = (second & 0x80) !== 0;
    if ((first & 0x70) !== 0 || !masked) {
      return invalid(1002, "protocol error");
    }
    if (opcode > 2 && opcode !== 8 && opcode !== 9 && opcode !== 10) {
      return invalid(1002, "protocol error");
    }
    let length = second & 0x7f,
      offset = 2;
    if (length === 126) {
      if (this.buffered < 4) {
        return INCOMPLETE;
      }
      length = header.readUInt16BE(2);
      offset = 4;
      if (length < 126) {
        return invalid(1002, "protocol error");
      }
    } else if (length === 127) {
      if (this.buffered < 10) {
        return INCOMPLETE;
      }
      const wide = header.readBigUInt64BE(2);
      if (wide > BigInt(MAX_MESSAGE_BYTES)) {
        return invalid(1009, "message too large");
      }
      length = Number(wide);
      offset = 10;
      if (length <= 65_535) {
        return invalid(1002, "protocol error");
      }
    }
    if (opcode >= 8 && (!fin || length > 125)) {
      return invalid(1002, "protocol error");
    }
    if (this.buffered < offset + 4 + length) {
      return INCOMPLETE;
    }
    this.consume(offset);
    const mask = this.consume(4),
      payload = Buffer.from(this.consume(length));
    for (let index = 0; index < payload.length; index += 1) {
      const maskedByte = payload[index] as number;
      payload[index] = maskedByte ^ (mask[index & 3] as number);
    }
    return { frame: { fin, opcode, payload }, kind: "frame" };
  }
}
