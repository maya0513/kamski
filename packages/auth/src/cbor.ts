export type CborValue =
  | boolean
  | Map<number | string, CborValue>
  | null
  | number
  | string
  | Uint8Array
  | CborValue[];

export interface CborDecoded {
  rest: Uint8Array;
  value: CborValue;
}

const MAX_DEPTH = 64;

function truncated(): Error {
  return new Error("CBOR data ends before the value is complete");
}

function readArgument(bytes: Uint8Array, offset: number, additional: number): [number, number] {
  if (additional < 24) {
    return [additional, offset];
  }
  const widths: Record<number, number> = { 24: 1, 25: 2, 26: 4, 27: 8 };
  const width = widths[additional];
  if (width === undefined) {
    throw new Error(`CBOR additional information ${additional} is not supported`);
  }
  if (offset + width > bytes.length) {
    throw truncated();
  }
  let value = 0;
  for (let index = 0; index < width; index += 1) {
    value = value * 256 + (bytes[offset + index] as number);
    if (!Number.isSafeInteger(value)) {
      throw new TypeError("CBOR integer is outside the safe integer range");
    }
  }
  return [value, offset + width];
}

function readBytes(bytes: Uint8Array, offset: number, length: number): [Uint8Array, number] {
  if (offset + length > bytes.length) {
    throw truncated();
  }
  return [bytes.slice(offset, offset + length), offset + length];
}

function decodeAt(bytes: Uint8Array, offset: number, depth: number): [CborValue, number] {
  if (depth > MAX_DEPTH) {
    throw new Error(`CBOR nesting exceeds the maximum depth of ${MAX_DEPTH}`);
  }
  if (offset >= bytes.length) {
    throw truncated();
  }
  const head = bytes[offset] as number,
    major = head >> 5,
    additional = head & 0x1f;
  if (major === 6 || major === 7) {
    if (major === 7 && additional >= 20 && additional <= 22) {
      return [{ 20: false, 21: true, 22: null }[additional] as boolean | null, offset + 1];
    }
    throw new Error(`CBOR major type ${major} is not supported`);
  }
  const [argument, afterArgument] = readArgument(bytes, offset + 1, additional);
  if (major === 0) {
    return [argument, afterArgument];
  }
  if (major === 1) {
    return [-1 - argument, afterArgument];
  }
  if (major === 2) {
    return readBytes(bytes, afterArgument, argument);
  }
  if (major === 3) {
    const [raw, after] = readBytes(bytes, afterArgument, argument);
    return [new TextDecoder("utf-8", { fatal: true }).decode(raw), after];
  }
  if (major === 4) {
    const items: CborValue[] = [];
    let cursor = afterArgument;
    for (let index = 0; index < argument; index += 1) {
      const [item, after] = decodeAt(bytes, cursor, depth + 1);
      items.push(item);
      cursor = after;
    }
    return [items, cursor];
  }
  const map = new Map<number | string, CborValue>();
  let cursor = afterArgument;
  for (let index = 0; index < argument; index += 1) {
    const [key, afterKey] = decodeAt(bytes, cursor, depth + 1),
      [entry, afterEntry] = decodeAt(bytes, afterKey, depth + 1);
    if (typeof key !== "number" && typeof key !== "string") {
      throw new TypeError("CBOR map key must be an integer or a text string");
    }
    if (map.has(key)) {
      throw new Error(`CBOR map key ${JSON.stringify(key)} is duplicated`);
    }
    map.set(key, entry);
    cursor = afterEntry;
  }
  return [map, cursor];
}

export function decodeCbor(bytes: Uint8Array): CborDecoded {
  const [value, after] = decodeAt(bytes, 0, 0);
  return { rest: bytes.slice(after), value };
}
