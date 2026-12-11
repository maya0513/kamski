import type { Signal } from "@preact/signals";

export class SerializeError extends Error {
  public override name = "SerializeError";
}

export class SignalDeserializeError extends SerializeError {
  public override name = "SignalDeserializeError";
  public constructor() {
    super("deserializing a signal requires a createSignal option");
  }
}

type Encoded =
  | ["null"]
  | ["undef"]
  | ["num", number | "NaN" | "Infinity" | "-Infinity" | "-0"]
  | ["str", string]
  | ["bool", boolean]
  | ["bigint", string]
  | ["date", string]
  | ["regexp", string, string]
  | ["ref", number]
  | ["arr", number, Encoded[]]
  | ["obj", number, [string, Encoded][]]
  | ["map", number, [Encoded, Encoded][]]
  | ["set", number, Encoded[]]
  | ["signal", Encoded];

export interface SerializeOptions {
  maxDepth?: number;
}

export interface DeserializeOptions extends SerializeOptions {
  createSignal?: (value: unknown) => unknown;
}

const SIGNAL_BRAND = Symbol.for("preact-signals");

function isSignal(value: object): value is Signal<unknown> {
  return (value as { brand?: unknown }).brand === SIGNAL_BRAND;
}

const DEFAULT_MAX_DEPTH = 512;

function encodeNumber(v: number): Encoded {
  if (Object.is(v, -0)) {
    return ["num", "-0"];
  }
  if (Number.isNaN(v)) {
    return ["num", "NaN"];
  }
  if (v === Infinity) {
    return ["num", "Infinity"];
  }
  if (v === -Infinity) {
    return ["num", "-Infinity"];
  }
  return ["num", v];
}

function isPlainObject(v: object): v is Record<string, unknown> {
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function serialize(value: unknown, options?: SerializeOptions): string {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const ids = new Map<object, number>();
  const encode = (v: unknown, depth: number): Encoded => {
    if (depth > maxDepth) {
      throw new SerializeError(`max depth ${maxDepth} exceeded`);
    }
    if (v === null) {
      return ["null"];
    }
    if (v === undefined) {
      return ["undef"];
    }
    const type = typeof v;
    if (type === "number") {
      return encodeNumber(v as number);
    }
    if (type === "string") {
      return ["str", v as string];
    }
    if (type === "boolean") {
      return ["bool", v as boolean];
    }
    if (type === "bigint") {
      return ["bigint", (v as bigint).toString()];
    }
    if (type === "function" || type === "symbol") {
      throw new SerializeError(`not serializable: ${type}`);
    }
    if (v instanceof Date) {
      return ["date", v.toISOString()];
    }
    if (v instanceof RegExp) {
      return ["regexp", v.source, v.flags];
    }
    if (isSignal(v as object)) {
      return ["signal", encode((v as Signal<unknown>).value, depth + 1)];
    }
    const existing = ids.get(v as object);
    if (existing !== undefined) {
      return ["ref", existing];
    }
    const id = ids.size;
    ids.set(v as object, id);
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
    if (isPlainObject(v as object)) {
      return [
        "obj",
        id,
        Object.entries(v as Record<string, unknown>).map((e): [string, Encoded] => [
          e[0],
          encode(e[1], depth + 1),
        ]),
      ];
    }
    throw new SerializeError(`not serializable: ${Object.prototype.toString.call(v)}`);
  };
  return JSON.stringify(encode(value, 0));
}

function decodeNumber(v: number | "NaN" | "Infinity" | "-Infinity" | "-0"): number {
  if (v === "-0") {
    return -0;
  }
  if (v === "NaN") {
    return Number.NaN;
  }
  if (v === "Infinity") {
    return Infinity;
  }
  if (v === "-Infinity") {
    return -Infinity;
  }
  return v;
}

function checkedId(id: unknown): number {
  if (typeof id !== "number" || !Number.isInteger(id) || id < 0) {
    throw new SerializeError("invalid encoded value");
  }
  return id;
}

function checkedItems<T>(items: unknown): T[] {
  if (!Array.isArray(items)) {
    throw new SerializeError("invalid encoded value");
  }
  return items as T[];
}

export function deserialize(text: string, options?: DeserializeOptions): unknown {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const parsed: unknown = JSON.parse(text);
  const root = Array.isArray(parsed) ? (parsed as Encoded) : legacyToEncoded(parsed, 0, maxDepth);
  const refs: unknown[] = [];
  const decode = (node: Encoded, depth: number): unknown => {
    if (depth > maxDepth) {
      throw new SerializeError(`max depth ${maxDepth} exceeded`);
    }
    if (!Array.isArray(node)) {
      throw new SerializeError("invalid encoded value");
    }
    switch (node[0]) {
      case "null":
        return null;
      case "undef":
        return undefined;
      case "num":
        return decodeNumber(node[1]);
      case "str":
      case "bool":
        return node[1];
      case "bigint":
        return BigInt(node[1]);
      case "date":
        return new Date(node[1]);
      case "regexp":
        return new RegExp(node[1], node[2]);
      case "signal": {
        if (options?.createSignal === undefined) {
          throw new SignalDeserializeError();
        }
        return options.createSignal(decode(node[1], depth + 1));
      }
      case "ref": {
        const found = refs[checkedId(node[1])];
        if (found === undefined) {
          throw new SerializeError(`unknown ref id: ${node[1]}`);
        }
        return found;
      }
      case "arr": {
        const arr: unknown[] = [];
        refs[checkedId(node[1])] = arr;
        for (const item of checkedItems<Encoded>(node[2])) {
          arr.push(decode(item, depth + 1));
        }
        return arr;
      }
      case "obj": {
        const obj: Record<string, unknown> = {};
        refs[checkedId(node[1])] = obj;
        for (const entry of checkedItems<[string, Encoded]>(node[2])) {
          const decoded = decode(entry[1], depth + 1);
          if (entry[0] === "__proto__") {
            Object.defineProperty(obj, entry[0], {
              configurable: true,
              enumerable: true,
              value: decoded,
              writable: true,
            });
          } else {
            obj[entry[0]] = decoded;
          }
        }
        return obj;
      }
      case "map": {
        const map = new Map();
        refs[checkedId(node[1])] = map;
        for (const entry of checkedItems<[Encoded, Encoded]>(node[2])) {
          map.set(decode(entry[0], depth + 1), decode(entry[1], depth + 1));
        }
        return map;
      }
      case "set": {
        const set = new Set();
        refs[checkedId(node[1])] = set;
        for (const item of checkedItems<Encoded>(node[2])) {
          set.add(decode(item, depth + 1));
        }
        return set;
      }
      default:
        throw new SerializeError("invalid encoded value");
    }
  };
  return decode(root, 0);
}

interface LegacyEncoded {
  $: string;
  v?: unknown;
  id?: unknown;
  items?: unknown;
  entries?: unknown;
}

function legacyToEncoded(value: unknown, depth: number, maxDepth: number): Encoded {
  if (depth > maxDepth) {
    throw new SerializeError(`max depth ${maxDepth} exceeded`);
  }
  if (typeof value !== "object" || value === null || !("$" in value)) {
    throw new SerializeError("invalid encoded value");
  }
  const node = value as LegacyEncoded;
  switch (node.$) {
    case "null":
      return ["null"];
    case "undef":
      return ["undef"];
    case "num":
      return ["num", node.v as number];
    case "str":
      return ["str", node.v as string];
    case "bool":
      return ["bool", node.v as boolean];
    case "bigint":
      return ["bigint", node.v as string];
    case "date":
      return ["date", node.v as string];
    case "regexp": {
      const pair = checkedItems<string>(node.v);
      return ["regexp", pair[0] as string, pair[1] as string];
    }
    case "ref":
      return ["ref", node.id as number];
    case "arr":
      return ["arr", node.id as number, checkedItems(node.items).map((item) => legacyToEncoded(item, depth + 1, maxDepth))];
    case "obj":
      return [
        "obj",
        node.id as number,
        checkedItems<[string, unknown]>(node.entries).map((entry): [string, Encoded] => [
          entry[0],
          legacyToEncoded(entry[1], depth + 1, maxDepth),
        ]),
      ];
    case "map":
      return [
        "map",
        node.id as number,
        checkedItems<[unknown, unknown]>(node.entries).map((entry): [Encoded, Encoded] => [
          legacyToEncoded(entry[0], depth + 1, maxDepth),
          legacyToEncoded(entry[1], depth + 1, maxDepth),
        ]),
      ];
    case "set":
      return ["set", node.id as number, checkedItems(node.items).map((item) => legacyToEncoded(item, depth + 1, maxDepth))];
    case "signal":
      return ["signal", legacyToEncoded(node.v, depth + 1, maxDepth)];
    default:
      throw new SerializeError("invalid encoded value");
  }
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
