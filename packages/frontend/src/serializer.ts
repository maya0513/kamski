import type { Signal } from "@preact/signals";
import {
  checkedBoolean,
  checkedEntry,
  checkedEpochMs,
  checkedId,
  checkedItems,
  checkedString,
  decodeNumber,
  encodeNumber,
  invalidEncoded,
  legacyToEncoded,
  SerializeError,
  SignalDeserializeError,
  type Encoded,
} from "./serializer-format.ts";

export { SerializeError, SignalDeserializeError } from "./serializer-format.ts";

export interface SerializeOptions {
  maxDepth?: number;
}

export interface DeserializeOptions extends SerializeOptions {
  createSignal?: ((value: unknown) => unknown) | undefined;
}

const SIGNAL_BRAND = Symbol.for("preact-signals");

function isSignal(value: object): value is Signal<unknown> {
  return (value as { brand?: unknown }).brand === SIGNAL_BRAND;
}

const DEFAULT_MAX_DEPTH = 512;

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

interface DecodeCtx {
  refs: unknown[];
  maxDepth: number;
  createSignal: ((value: unknown) => unknown) | undefined;
  decode(node: unknown, depth: number): unknown;
}

function decodeContainer(node: unknown[], depth: number, ctx: DecodeCtx): unknown {
  switch (node[0]) {
    case "signal": {
      if (ctx.createSignal === undefined) {
        throw new SignalDeserializeError();
      }
      return ctx.createSignal(ctx.decode(node[1], depth + 1));
    }
    case "ref": {
      const id = checkedId(node[1]),
        found = ctx.refs[id];
      if (found === undefined) {
        throw new SerializeError(`unknown ref id: ${id}`);
      }
      return found;
    }
    case "arr": {
      const arr: unknown[] = [];
      ctx.refs[checkedId(node[1])] = arr;
      for (const item of checkedItems(node[2])) {
        arr.push(ctx.decode(item, depth + 1));
      }
      return arr;
    }
    case "obj": {
      const obj: Record<string, unknown> = {};
      ctx.refs[checkedId(node[1])] = obj;
      for (const rawEntry of checkedItems(node[2])) {
        const entry = checkedEntry(rawEntry),
          key = checkedString(entry[0]),
          decoded = ctx.decode(entry[1], depth + 1);
        if (key === "__proto__") {
          Object.defineProperty(obj, key, {
            configurable: true,
            enumerable: true,
            value: decoded,
            writable: true,
          });
        } else {
          obj[key] = decoded;
        }
      }
      return obj;
    }
    case "map": {
      const map = new Map();
      ctx.refs[checkedId(node[1])] = map;
      for (const rawEntry of checkedItems(node[2])) {
        const entry = checkedEntry(rawEntry);
        map.set(ctx.decode(entry[0], depth + 1), ctx.decode(entry[1], depth + 1));
      }
      return map;
    }
    case "set": {
      const set = new Set();
      ctx.refs[checkedId(node[1])] = set;
      for (const item of checkedItems(node[2])) {
        set.add(ctx.decode(item, depth + 1));
      }
      return set;
    }
    default: {
      throw invalidEncoded();
    }
  }
}

export function deserialize(text: string, options?: DeserializeOptions): unknown {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const parsed: unknown = JSON.parse(text);
  const root: unknown =
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? legacyToEncoded(parsed, 0, maxDepth)
      : parsed;
  const ctx: DecodeCtx = {
    createSignal: options?.createSignal,
    decode(node: unknown, depth: number): unknown {
      if (depth > maxDepth) {
        throw new SerializeError(`max depth ${maxDepth} exceeded`);
      }
      if (!Array.isArray(node)) {
        if (
          node === null ||
          typeof node === "string" ||
          typeof node === "number" ||
          typeof node === "boolean"
        ) {
          return node;
        }
        throw invalidEncoded();
      }
      switch (node[0]) {
        case "null": {
          return null;
        }
        case "undef": {
          return undefined;
        }
        case "num": {
          return decodeNumber(node[1]);
        }
        case "str": {
          return checkedString(node[1]);
        }
        case "bool": {
          return checkedBoolean(node[1]);
        }
        case "bigint": {
          return BigInt(checkedString(node[1]));
        }
        case "date": {
          return typeof node[1] === "string"
            ? new Date(checkedString(node[1]))
            : new Date(checkedEpochMs(node[1]));
        }
        case "regexp": {
          return new RegExp(checkedString(node[1]), checkedString(node[2]));
        }
        default: {
          return decodeContainer(node, depth, ctx);
        }
      }
    },
    maxDepth,
    refs: [],
  };
  return ctx.decode(root, 0);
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
