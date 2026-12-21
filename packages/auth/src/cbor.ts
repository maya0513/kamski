const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export type CborValue =
  | number
  | string
  | Uint8Array
  | boolean
  | null
  | CborValue[]
  | Map<number | string, CborValue>;

interface Reader {
  bytes: Uint8Array;
  offset: number;
}

function readByte(reader: Reader): number {
  const byte = reader.bytes[reader.offset];
  if (byte === undefined) {
    throw new TypeError("CBOR data ends before the value is complete");
  }
  reader.offset += 1;
  return byte;
}

function readBytes(reader: Reader, length: number): Uint8Array {
  if (reader.offset + length > reader.bytes.length) {
    throw new TypeError("CBOR data ends before the value is complete");
  }
  const slice = reader.bytes.slice(reader.offset, reader.offset + length);
  reader.offset += length;
  return slice;
}

function readArgument(reader: Reader, info: number): number {
  if (info < 24) {
    return info;
  }
  if (info === 24) {
    return readByte(reader);
  }
  if (info === 25) {
    const bytes = readBytes(reader, 2);
    return ((bytes[0] as number) << 8) | (bytes[1] as number);
  }
  if (info === 26) {
    const bytes = readBytes(reader, 4);
    return (
      (bytes[0] as number) * 2 ** 24 +
      ((bytes[1] as number) << 16) +
      ((bytes[2] as number) << 8) +
      (bytes[3] as number)
    );
  }
  if (info === 27) {
    const bytes = readBytes(reader, 8);
    let value = 0;
    for (const byte of bytes) {
      value = value * 256 + byte;
    }
    if (!Number.isSafeInteger(value)) {
      throw new TypeError("CBOR integer is outside the safe integer range");
    }
    return value;
  }
  throw new TypeError(
    `CBOR additional information ${info} is not supported: indefinite-length and reserved encodings are not accepted`,
  );
}

const MAX_DEPTH = 64;

function readValue(reader: Reader, depth: number): CborValue {
  if (depth > MAX_DEPTH) {
    throw new TypeError(`CBOR nesting exceeds the maximum depth of ${MAX_DEPTH}`);
  }
  const initial = readByte(reader),
    major = initial >> 5,
    info = initial & 0x1f;
  if (major === 0) {
    return readArgument(reader, info);
  }
  if (major === 1) {
    return -1 - readArgument(reader, info);
  }
  if (major === 2) {
    return readBytes(reader, readArgument(reader, info));
  }
  if (major === 3) {
    return utf8Decoder.decode(readBytes(reader, readArgument(reader, info)));
  }
  if (major === 4) {
    const length = readArgument(reader, info),
      values: CborValue[] = [];
    for (let index = 0; index < length; index += 1) {
      values.push(readValue(reader, depth + 1));
    }
    return values;
  }
  if (major === 5) {
    const length = readArgument(reader, info),
      map = new Map<number | string, CborValue>();
    for (let index = 0; index < length; index += 1) {
      const key = readValue(reader, depth + 1);
      if (typeof key !== "number" && typeof key !== "string") {
        throw new TypeError("CBOR map key must be a number or string");
      }
      if (map.has(key)) {
        throw new TypeError("CBOR map key is duplicated");
      }
      map.set(key, readValue(reader, depth + 1));
    }
    return map;
  }
  if (major === 7) {
    if (info === 20) {
      return false;
    }
    if (info === 21) {
      return true;
    }
    if (info === 22) {
      return null;
    }
  }
  throw new TypeError(
    `CBOR major type ${major} is not supported: unsigned and negative integers, byte and text strings, arrays, maps, and false, true, and null are accepted`,
  );
}

export function decodeCbor(bytes: Uint8Array): { rest: Uint8Array; value: CborValue } {
  const reader: Reader = { bytes, offset: 0 },
    value = readValue(reader, 0);
  return { rest: bytes.slice(reader.offset), value };
}
