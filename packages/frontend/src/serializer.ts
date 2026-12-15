import type { Signal } from "@preact/signals";
import { decodeEncoded, type DeserializeOptions } from "./serializer-decode.ts";
import {
  DEFAULT_MAX_DEPTH,
  encodeNumber,
  SerializeError,
  type Encoded,
} from "./serializer-format.ts";

export { SerializeError, SignalDeserializeError } from "./serializer-format.ts";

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

function encodeFlatValue(item: unknown): string | null {
  if (item === null) {
    return "null";
  }
  if (item === undefined) {
    return '["undef"]';
  }
  if (typeof item === "string") {
    return JSON.stringify(item);
  }
  if (typeof item === "boolean") {
    return item ? "true" : "false";
  }
  if (typeof item === "number" && Number.isFinite(item) && !Object.is(item, -0)) {
    return String(item);
  }
  if (typeof item === "bigint") {
    return `["bigint","${item.toString()}"]`;
  }
  return null;
}

function serializeFlatObject(value: unknown, maxDepth: number): string | null {
  if (typeof value !== "object" || value === null || !isPlainObject(value)) {
    return null;
  }
  const keys = Object.keys(value);
  if (maxDepth < 0 || (keys.length > 0 && maxDepth < 1)) {
    return null;
  }
  let out = '["obj",0,[';
  let index = 0;
  for (const key of keys) {
    const encoded = encodeFlatValue(value[key]);
    if (encoded === null) {
      return null;
    }
    out += `${index === 0 ? "" : ","}[${JSON.stringify(key)},${encoded}]`;
    index += 1;
  }
  return `${out}]]`;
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
): [Encoded, Encoded][] {
  const entries: [Encoded, Encoded][] = [];
  for (const entry of value) {
    entries.push([encode(entry[0], depth + 1), encode(entry[1], depth + 1)]);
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
): [string, Encoded][] {
  const keys = Object.keys(value);
  const entries: [string, Encoded][] = [];
  for (const key of keys) {
    entries.push([key, encode(value[key], depth + 1)]);
  }
  return entries;
}

export function serialize(value: unknown, options?: SerializeOptions): string {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const flat = serializeFlatObject(value, maxDepth);
  if (flat !== null) {
    return flat;
  }
  const ids = new Map<object, number>();
  const encode = (v: unknown, depth: number): Encoded => {
    if (depth > maxDepth) {
      throw new SerializeError(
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
      throw new SerializeError(
        `a ${typeof v} is not serializable: pass plain data, a Date, a RegExp, a Map, a Set, or a signal`,
      );
    }
    if (v instanceof Date) {
      const epochMs = v.getTime();
      if (Number.isNaN(epochMs)) {
        throw new SerializeError(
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
      return ["map", id, encodeMapEntries(v, depth, encode)];
    }
    if (v instanceof Set) {
      return ["set", id, encodeSetItems(v, depth, encode)];
    }
    if (isPlainObject(v)) {
      return ["obj", id, encodeObjectEntries(v, depth, encode)];
    }
    throw new SerializeError(
      `${Object.prototype.toString.call(v)} is not serializable: pass plain data, a Date, a RegExp, a Map, a Set, or a signal`,
    );
  };
  return JSON.stringify(encode(value, 0));
}

export function deserialize(text: string, options?: DeserializeOptions): unknown {
  const parsed: unknown = JSON.parse(text);
  return decodeEncoded(parsed, options);
}

export type Serializable<T> = T extends string | number | boolean | bigint | null | undefined
  ? T
  : T extends Date | RegExp
    ? T
    : T extends Signal<infer U>
      ? Signal<Serializable<U>>
      : T extends readonly (infer U)[]
        ? readonly Serializable<U>[]
        : T extends Map<infer K, infer V>
          ? Map<Serializable<K>, Serializable<V>>
          : T extends Set<infer U>
            ? Set<Serializable<U>>
            : T extends object
              ? { [K in keyof T]: Serializable<T[K]> }
              : never;
