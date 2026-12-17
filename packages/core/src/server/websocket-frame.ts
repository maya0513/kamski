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

export interface FrameReader {
  readonly buffered: number;
  push(chunk: Buffer): void;
  read(): FrameRead;
}

interface FrameReaderState {
  buffered: number;
  chunkIndex: number;
  chunks: Buffer[];
  headOffset: number;
}

function pushChunk(state: FrameReaderState, chunk: Buffer): void {
  if (chunk.length > 0) {
    state.chunks.push(chunk);
    state.buffered += chunk.length;
  }
}

function peekBytes(state: FrameReaderState, count: number): Buffer {
  const first = state.chunks[state.chunkIndex] as Buffer,
    available = first.length - state.headOffset;
  if (available >= count) {
    return first.subarray(state.headOffset, state.headOffset + count);
  }
  const parts: Buffer[] = [first.subarray(state.headOffset)];
  let remaining = count - available;
  for (let index = state.chunkIndex + 1; remaining > 0; index += 1) {
    const chunk = state.chunks[index] as Buffer,
      take = Math.min(remaining, chunk.length);
    parts.push(chunk.subarray(0, take));
    remaining -= take;
  }
  return Buffer.concat(parts, count);
}

function consumeBytes(state: FrameReaderState, count: number): Buffer {
  if (count === 0) {
    return Buffer.alloc(0);
  }
  const out = peekBytes(state, count);
  let remaining = count;
  while (remaining > 0) {
    const first = state.chunks[state.chunkIndex] as Buffer,
      available = first.length - state.headOffset;
    if (available > remaining) {
      state.headOffset += remaining;
      remaining = 0;
    } else {
      remaining -= available;
      state.chunkIndex += 1;
      state.headOffset = 0;
    }
  }
  state.buffered -= count;
  if (state.chunkIndex === state.chunks.length) {
    state.chunks = [];
    state.chunkIndex = 0;
  } else if (state.chunkIndex >= 1024 && state.chunkIndex * 2 >= state.chunks.length) {
    state.chunks = state.chunks.slice(state.chunkIndex);
    state.chunkIndex = 0;
  }
  return out;
}

function readFrame(state: FrameReaderState): FrameRead {
  if (state.buffered < 2) {
    return INCOMPLETE;
  }
  const header = peekBytes(state, Math.min(14, state.buffered)),
    first = header.readUInt8(0),
    second = header.readUInt8(1),
    fin = (first & 0x80) !== 0,
    opcode = first & 15,
    masked = (second & 0x80) !== 0;
  if ((first & 0x70) !== 0 || !masked) {
    return invalid(1002, "protocol error");
  }
  if (opcode > 2 && opcode !== 8 && opcode !== 9 && opcode !== 10) {
    return invalid(1002, "protocol error");
  }
  let length = second & 127,
    offset = 2;
  if (length === 126) {
    if (state.buffered < 4) {
      return INCOMPLETE;
    }
    length = header.readUInt16BE(2);
    offset = 4;
    if (length < 126) {
      return invalid(1002, "protocol error");
    }
  } else if (length === 127) {
    if (state.buffered < 10) {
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
  if (state.buffered < offset + 4 + length) {
    return INCOMPLETE;
  }
  consumeBytes(state, offset);
  const mask = consumeBytes(state, 4),
    payload = Buffer.from(consumeBytes(state, length));
  for (let index = 0; index < payload.length; index += 1) {
    const maskedByte = payload[index] as number;
    payload[index] = maskedByte ^ (mask[index & 3] as number);
  }
  return { frame: { fin, opcode, payload }, kind: "frame" };
}

export function createFrameReader(): FrameReader {
  const state: FrameReaderState = { buffered: 0, chunkIndex: 0, chunks: [], headOffset: 0 };
  return {
    get buffered(): number {
      return state.buffered;
    },
    push: (chunk: Buffer): void => {
      pushChunk(state, chunk);
    },
    read: (): FrameRead => readFrame(state),
  };
}
