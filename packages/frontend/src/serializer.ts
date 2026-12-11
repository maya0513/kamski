import type { Signal } from "@preact/signals";
import { decodeEncoded, type DeserializeOptions } from "./serializer-decode.ts";
import { DEFAULT_MAX_DEPTH, SerializeError, type Encoded } from "./serializer-format.ts";
import { encodeNumber, legacyToEncoded } from "./serializer-legacy.ts";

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
  for (const [index, key] of keys.entries()) {
    const encoded = encodeFlatValue(value[key]);
    if (encoded === null) {
      return null;
    }
    out += `${index === 0 ? "" : ","}[${JSON.stringify(key)},${encoded}]`;
  }
  return `${out}]]`;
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
      throw new SerializeError(`max depth ${maxDepth} exceeded`);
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
      throw new SerializeError(`not serializable: ${typeof v}`);
    }
    if (v instanceof Date) {
      const epochMs = v.getTime();
      if (Number.isNaN(epochMs)) {
        throw new SerializeError("not serializable: invalid date");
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
      return ["arr", id, v.map((item) => encode(item, depth + 1))];
    }
    if (v instanceof Map) {
      return [
        "map",
        id,
        [...v.entries()].map((e): [Encoded, Encoded] => [
          encode(e[0], depth + 1),
          encode(e[1], depth + 1),
        ]),
      ];
    }
    if (v instanceof Set) {
      return ["set", id, [...v.values()].map((item) => encode(item, depth + 1))];
    }
    if (isPlainObject(v)) {
      return [
        "obj",
        id,
        Object.entries(v).map((e): [string, Encoded] => [e[0], encode(e[1], depth + 1)]),
      ];
    }
    throw new SerializeError(`not serializable: ${Object.prototype.toString.call(v)}`);
  };
  return JSON.stringify(encode(value, 0));
}

export function deserialize(text: string, options?: DeserializeOptions): unknown {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const parsed: unknown = JSON.parse(text);
  const root: unknown =
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? legacyToEncoded(parsed, 0, maxDepth)
      : parsed;
  return decodeEncoded(root, options);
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
