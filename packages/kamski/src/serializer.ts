/**
 * 直列化可能な props のエンコーディング：island の props として
 * サーバ→クライアントの境界を越えることが許される唯一の値たち。
 *
 * 習った相手：Fresh（その「Serializable types」のリスト：プリミ
 * ティブ、Date、RegExp、Map、Set、bigint、特殊な数、素のオブジェ
 * クト／配列、循環・共有参照、そして内部の値が直列化可能な Preact
 * Signal）。関数、シンボル、クラスインスタンスは拒否する。
 *
 * /proofs の Lean モデルに強制された設計上の注意：デコードは無制限の
 * 再帰ではなく明示的な fuel（maxDepth）で制限される。悪意ある
 * ペイロードがスタックを際限なく伸ばすことはできない。
 */
import { Signal, signal } from "@preact/signals";

export class SerializeError extends Error {
  public override name = "SerializeError";
}

type Encoded =
  | { $: "null" }
  | { $: "undef" }
  | { $: "num"; v: number | "NaN" | "Infinity" | "-Infinity" | "-0" }
  | { $: "str"; v: string }
  | { $: "bool"; v: boolean }
  | { $: "bigint"; v: string }
  | { $: "date"; v: string }
  | { $: "regexp"; v: [string, string] }
  | { $: "ref"; id: number }
  | { $: "arr"; id: number; items: Encoded[] }
  | { $: "obj"; id: number; entries: [string, Encoded][] }
  | { $: "map"; id: number; entries: [Encoded, Encoded][] }
  | { $: "set"; id: number; items: Encoded[] }
  | { $: "signal"; v: Encoded };

export interface SerializeOptions {
  maxDepth?: number;
}

const DEFAULT_MAX_DEPTH = 512;

type EncodeFn = (v: unknown, depth: number) => Encoded;

function encodeNumber(v: number): Encoded {
  if (Object.is(v, -0)) {
    return { $: "num", v: "-0" };
  }
  if (Number.isNaN(v)) {
    return { $: "num", v: "NaN" };
  }
  if (v === Infinity) {
    return { $: "num", v: "Infinity" };
  }
  if (v === -Infinity) {
    return { $: "num", v: "-Infinity" };
  }
  return { $: "num", v };
}

type LeafResult = { leaf: Encoded } | { composite: object };

function encodeLeaf(v: unknown, depth: number, encode: EncodeFn): LeafResult {
  if (v === null) {
    return { leaf: { $: "null" } };
  }
  if (v === undefined) {
    return { leaf: { $: "undef" } };
  }
  if (typeof v === "number") {
    return { leaf: encodeNumber(v) };
  }
  if (typeof v === "string") {
    return { leaf: { $: "str", v } };
  }
  if (typeof v === "boolean") {
    return { leaf: { $: "bool", v } };
  }
  if (typeof v === "bigint") {
    return { leaf: { $: "bigint", v: v.toString() } };
  }
  if (typeof v === "function" || typeof v === "symbol") {
    throw new SerializeError(`not serializable: ${typeof v}`);
  }
  if (v instanceof Date) {
    return { leaf: { $: "date", v: v.toISOString() } };
  }
  if (v instanceof RegExp) {
    return { leaf: { $: "regexp", v: [v.source, v.flags] } };
  }
  if (v instanceof Signal) {
    return { leaf: { $: "signal", v: encode(v.value, depth + 1) } };
  }
  return { composite: v };
}

interface EncodeCtx {
  encode: EncodeFn;
  ids: Map<object, number>;
}

function encodeComposite(v: object, depth: number, ctx: EncodeCtx): Encoded {
  const { encode, ids } = ctx;
  const existing = ids.get(v);
  if (existing !== undefined) {
    return { $: "ref", id: existing };
  }
  const id = ids.size;
  ids.set(v, id);
  if (Array.isArray(v)) {
    return { $: "arr", id, items: v.map((item) => encode(item, depth + 1)) };
  }
  if (v instanceof Map) {
    return {
      $: "map",
      entries: [...v.entries()].map((e): [Encoded, Encoded] => [
        encode(e[0], depth + 1),
        encode(e[1], depth + 1),
      ]),
      id,
    };
  }
  if (v instanceof Set) {
    return { $: "set", id, items: [...v.values()].map((item) => encode(item, depth + 1)) };
  }
  if (isPlainObject(v)) {
    return {
      $: "obj",
      entries: Object.entries(v).map((e): [string, Encoded] => [e[0], encode(e[1], depth + 1)]),
      id,
    };
  }
  throw new SerializeError(`not serializable: ${Object.prototype.toString.call(v)}`);
}

export function serialize(value: unknown, options?: SerializeOptions): string {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const ids = new Map<object, number>();
  const encode: EncodeFn = (v, depth) => {
    if (depth > maxDepth) {
      throw new SerializeError(`max depth ${maxDepth} exceeded`);
    }
    const result = encodeLeaf(v, depth, encode);
    if ("leaf" in result) {
      return result.leaf;
    }
    return encodeComposite(result.composite, depth, ctx);
  };
  const ctx: EncodeCtx = { encode, ids };
  return JSON.stringify(encode(value, 0));
}

function isPlainObject(v: object): v is Record<string, unknown> {
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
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

type DecodeFn = (node: Encoded, depth: number) => unknown;

type ContainerEncoded = Extract<Encoded, { $: "ref" | "arr" | "obj" | "map" | "set" }>;

interface DecodeCtx {
  decode: DecodeFn;
  refs: Map<number, unknown>;
}

function decodeRef(node: Extract<ContainerEncoded, { $: "ref" }>, ctx: DecodeCtx): unknown {
  if (!ctx.refs.has(node.id)) {
    throw new SerializeError(`unknown ref id: ${node.id}`);
  }
  return ctx.refs.get(node.id);
}

function decodeArray(
  node: Extract<ContainerEncoded, { $: "arr" }>,
  depth: number,
  ctx: DecodeCtx,
): unknown {
  const arr: unknown[] = [];
  ctx.refs.set(node.id, arr);
  for (const item of node.items) {
    arr.push(ctx.decode(item, depth + 1));
  }
  return arr;
}

function decodeObject(
  node: Extract<ContainerEncoded, { $: "obj" }>,
  depth: number,
  ctx: DecodeCtx,
): unknown {
  const obj: Record<string, unknown> = {};
  ctx.refs.set(node.id, obj);
  for (const [key, val] of node.entries) {
    // 代入ではなく defineProperty："__proto__" キーは新しい
    // オブジェクトのプロトタイプを書き換えるのではなく、
    // 自前プロパティにならなければならない。
    Object.defineProperty(obj, key, {
      configurable: true,
      enumerable: true,
      value: ctx.decode(val, depth + 1),
      writable: true,
    });
  }
  return obj;
}

function decodeMap(
  node: Extract<ContainerEncoded, { $: "map" }>,
  depth: number,
  ctx: DecodeCtx,
): unknown {
  const map = new Map();
  ctx.refs.set(node.id, map);
  for (const [k, val] of node.entries) {
    map.set(ctx.decode(k, depth + 1), ctx.decode(val, depth + 1));
  }
  return map;
}

function decodeSet(
  node: Extract<ContainerEncoded, { $: "set" }>,
  depth: number,
  ctx: DecodeCtx,
): unknown {
  const set = new Set();
  ctx.refs.set(node.id, set);
  for (const item of node.items) {
    set.add(ctx.decode(item, depth + 1));
  }
  return set;
}

function decodeContainer(node: ContainerEncoded, depth: number, ctx: DecodeCtx): unknown {
  if (node.$ === "ref") {
    return decodeRef(node, ctx);
  }
  if (node.$ === "arr") {
    return decodeArray(node, depth, ctx);
  }
  if (node.$ === "obj") {
    return decodeObject(node, depth, ctx);
  }
  if (node.$ === "map") {
    return decodeMap(node, depth, ctx);
  }
  return decodeSet(node, depth, ctx);
}

const ENCODED_TAGS: ReadonlySet<string> = new Set([
  "null",
  "undef",
  "num",
  "str",
  "bool",
  "bigint",
  "date",
  "regexp",
  "ref",
  "arr",
  "obj",
  "map",
  "set",
  "signal",
]);

function isEncoded(value: unknown): value is Encoded {
  return (
    typeof value === "object" &&
    value !== null &&
    "$" in value &&
    typeof value.$ === "string" &&
    ENCODED_TAGS.has(value.$)
  );
}

export function deserialize(text: string, options?: SerializeOptions): unknown {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const parsed: unknown = JSON.parse(text);
  const refs = new Map<number>();
  const decode: DecodeFn = (node, depth) => {
    if (depth > maxDepth) {
      throw new SerializeError(`max depth ${maxDepth} exceeded`);
    }
    if (node.$ === "null") {
      return null;
    }
    if (node.$ === "undef") {
      return undefined;
    }
    if (node.$ === "num") {
      return decodeNumber(node.v);
    }
    if (node.$ === "str") {
      return node.v;
    }
    if (node.$ === "bool") {
      return node.v;
    }
    if (node.$ === "bigint") {
      return BigInt(node.v);
    }
    if (node.$ === "date") {
      return new Date(node.v);
    }
    if (node.$ === "regexp") {
      return new RegExp(node.v[0], node.v[1]);
    }
    if (node.$ === "signal") {
      return signal(decode(node.v, depth + 1));
    }
    return decodeContainer(node, depth, ctx);
  };
  const ctx: DecodeCtx = { decode, refs };
  if (isEncoded(parsed)) {
    return decode(parsed, 0);
  }
  throw new SerializeError("invalid encoded value");
}

/** 実行時ルールの型レベルの鏡像。island の props のためのガード。 */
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
