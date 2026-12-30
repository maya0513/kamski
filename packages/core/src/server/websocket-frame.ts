export const MAX_MESSAGE_BYTES = 1_048_576;

export interface ParsedFrame {
  fin: boolean;
  opcode: number;
  payload: Buffer;
  rest: Buffer;
}

export type FrameParseResult =
  | { frame: ParsedFrame; kind: "frame" }
  | { closeCode: number; kind: "error" }
  | { kind: "incomplete" };

export function parseFrame(buffer: Buffer): FrameParseResult {
  if (buffer.length < 2) {
    return { kind: "incomplete" };
  }
  const first = buffer.readUInt8(0);
  const second = buffer.readUInt8(1);
  const fin = first >= 128;
  const rsv = first & 112;
  const opcode = first & 15;
  const masked = second >= 128;
  let length = second & 127;
  let offset = 2;
  if (rsv !== 0 || !masked) {
    return { closeCode: 1002, kind: "error" };
  }
  if (![0, 1, 2, 8, 9, 10].includes(opcode)) {
    return { closeCode: 1002, kind: "error" };
  }
  if (length === 126) {
    if (buffer.length < offset + 2) {
      return { kind: "incomplete" };
    }
    length = buffer.readUInt16BE(offset);
    offset += 2;
    if (length < 126) {
      return { closeCode: 1002, kind: "error" };
    }
  } else if (length === 127) {
    if (buffer.length < offset + 8) {
      return { kind: "incomplete" };
    }
    const declared = buffer.readBigUInt64BE(offset);
    offset += 8;
    if (declared > BigInt(MAX_MESSAGE_BYTES)) {
      return { closeCode: 1009, kind: "error" };
    }
    if (declared < 65_536n) {
      return { closeCode: 1002, kind: "error" };
    }
    length = Number(declared);
  }
  if (opcode >= 8 && (!fin || length > 125)) {
    return { closeCode: 1002, kind: "error" };
  }
  if (buffer.length < offset + 4 + length) {
    return { kind: "incomplete" };
  }
  const mask = buffer.subarray(offset, offset + 4);
  const maskedPayload = buffer.subarray(offset + 4, offset + 4 + length);
  const payload = Buffer.alloc(length);
  for (let index = 0; index < length; index += 1) {
    payload[index] = maskedPayload.readUInt8(index) ^ mask.readUInt8(index % 4);
  }
  return {
    frame: { fin, opcode, payload, rest: buffer.subarray(offset + 4 + length) },
    kind: "frame",
  };
}

export function encodeFrame(opcode: number, payload: Buffer): Buffer {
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
