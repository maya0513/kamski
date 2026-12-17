import type { Signal } from "@preact/signals";
import { decodeEncoded, type DeserializeOptions } from "./serializer-decode.ts";
import {
  DEFAULT_MAX_DEPTH,
  encodeNumber,
  createSerializeError,
  type Encoded,
} from "./serializer-format.ts";

export {
  createSerializeError,
  createSignalDeserializeError,
  isSerializeError,
  isSignalDeserializeError,
  type SerializeError,
  type SignalDeserializeError,
} from "./serializer-format.ts";

export interface SerializeOptions {
  maxDepth?: number;
}

export type { DeserializeOptions } from "./serializer-decode.ts";

const SIGNAL_BRAND = Symbol.for("preact-signals");

function isSignal(value: object): value is Signal<unknown> {
  return (value as { brand?: unknown }).brand === SIGNAL_BRAND;
}

function isPlainObject(v: object): v is Record<string, unknown> {
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

interface SeenObjects {
  list: object[];
  set: Set<object> | null;
}

function trackSeen(seen: SeenObjects, current: object): boolean {
  if (
    (seen.set === null ? seen.list.includes(current) : seen.set.has(current)) ||
    "toJSON" in current
  ) {
    return false;
  }
  if (seen.set === null) {
    seen.list.push(current);
    if (seen.list.length === 128) {
      seen.set = new Set(seen.list);
    }
  } else {
    seen.set.add(current);
  }
  return true;
}

function pushPlainChildren(args: {
  current: object;
  depth: number;
  depths: number[];
  stack: unknown[];
}): boolean {
  const { current, depth, depths, stack } = args;
  if (Array.isArray(current)) {
    for (let index = 0; index < current.length; index += 1) {
      if (!(index in current)) {
        return false;
      }
      stack.push(current[index]);
      depths.push(depth + 1);
    }
    return true;
  }
  if (isPlainObject(current)) {
    for (const key of Object.keys(current)) {
      stack.push(current[key]);
      depths.push(depth + 1);
    }
    return true;
  }
  return false;
}

function isPlainJsonValue(value: unknown, maxDepth: number): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  if (!Array.isArray(value) && !isPlainObject(value)) {
    return false;
  }
  const seen: SeenObjects = { list: [], set: null },
    stack: unknown[] = [value],
    depths: number[] = [0];
  while (stack.length > 0) {
    const current = stack.pop(),
      depth = depths.pop() as number;
    if (depth > maxDepth) {
      return false;
    }
    if (typeof current === "number") {
      if (!Number.isFinite(current) || Object.is(current, -0)) {
        return false;
      }
    } else if (typeof current === "object" && current !== null) {
      if (!trackSeen(seen, current) || !pushPlainChildren({ current, depth, depths, stack })) {
        return false;
      }
    } else if (current !== null && typeof current !== "string" && typeof current !== "boolean") {
      return false;
    }
  }
  return true;
}

type EncodeValue = (value: unknown, depth: number) => Encoded;

function encodeArrayItems(value: unknown[], depth: number, encode: EncodeValue): Encoded[] {
  const items: Encoded[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (index in value) {
      items[index] = encode(value[index], depth + 1);
    }
  }
  items.length = value.length;
  return items;
}

function encodeMapEntries(
  value: Map<unknown, unknown>,
  depth: number,
  encode: EncodeValue,
): Encoded[] {
  const entries: Encoded[] = [];
  for (const entry of value) {
    entries.push(encode(entry[0], depth + 1), encode(entry[1], depth + 1));
  }
  return entries;
}

function encodeSetItems(value: Set<unknown>, depth: number, encode: EncodeValue): Encoded[] {
  const items: Encoded[] = [];
  for (const item of value) {
    items.push(encode(item, depth + 1));
  }
  return items;
}

function encodeObjectEntries(
  value: Record<string, unknown>,
  depth: number,
  encode: EncodeValue,
): (string | Encoded)[] {
  const keys = Object.keys(value);
  const entries: (string | Encoded)[] = [];
  for (const key of keys) {
    entries.push(key, encode(value[key], depth + 1));
  }
  return entries;
}

export function serialize(value: unknown, options?: SerializeOptions): string {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  if (isPlainJsonValue(value, maxDepth)) {
    return JSON.stringify(["json", value]);
  }
  const ids = new Map<object, number>();
  const encode = (v: unknown, depth: number): Encoded => {
    if (depth > maxDepth) {
      throw createSerializeError(
        `value nesting exceeds the serializer max depth of ${maxDepth}: flatten the value, or raise maxDepth`,
      );
    }
    if (v === null) {
      return null;
    }
    if (v === undefined) {
      return ["undef"];
    }
    if (typeof v === "number") {
      return encodeNumber(v);
    }
    if (typeof v === "string" || typeof v === "boolean") {
      return v;
    }
    if (typeof v === "bigint") {
      return ["bigint", v.toString()];
    }
    if (typeof v === "function" || typeof v === "symbol") {
      throw createSerializeError(
        `a ${typeof v} is not serializable: pass plain data, a Date, a RegExp, a Map, a Set, or a signal`,
      );
    }
    if (v instanceof Date) {
      const epochMs = v.getTime();
      if (Number.isNaN(epochMs)) {
        throw createSerializeError(
          "an invalid Date is not serializable: pass a Date with a finite time",
        );
      }
      return ["date", epochMs];
    }
    if (v instanceof RegExp) {
      return ["regexp", v.source, v.flags];
    }
    if (isSignal(v)) {
      return ["signal", encode(v.value, depth + 1)];
    }
    const existing = ids.get(v);
    if (existing !== undefined) {
      return ["ref", existing];
    }
    const id = ids.size;
    ids.set(v, id);
    if (Array.isArray(v)) {
      return ["arr", id, encodeArrayItems(v, depth, encode)];
    }
    if (v instanceof Map) {
      return ["map2", id, encodeMapEntries(v, depth, encode)];
    }
    if (v instanceof Set) {
      return ["set", id, encodeSetItems(v, depth, encode)];
    }
    if (isPlainObject(v)) {
      return ["obj2", id, encodeObjectEntries(v, depth, encode)];
    }
    throw createSerializeError(
      `${Object.prototype.toString.call(v)} is not serializable: pass plain data, a Date, a RegExp, a Map, a Set, or a signal`,
    );
  };
  return JSON.stringify(encode(value, 0));
}

export function deserialize(text: string, options?: DeserializeOptions): unknown {
  const parsed: unknown = JSON.parse(text);
  return decodeEncoded(parsed, options);
}
