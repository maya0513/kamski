import {
  assertMaxDepth,
  createSerializeError,
  DEFAULT_MAX_DEPTH,
  depthError,
  isPlainObject,
  isSignalValue,
  type SerializeOptions,
} from "./serializer-format.ts";

export {
  createSerializeError,
  createSignalDeserializeError,
  isSerializeError,
  isSignalDeserializeError,
  type DeserializeOptions,
  type SerializeError,
  type SerializeOptions,
} from "./serializer-format.ts";
export { deserialize } from "./serializer-decode.ts";

const PASS_PLAIN = "pass plain data, a Date, a RegExp, a Map, a Set, or a signal";

function notSerializable(what: string): Error {
  return createSerializeError(`${what} is not serializable: ${PASS_PLAIN}`);
}

function assertSerializableLeaf(value: unknown): void {
  if (typeof value === "function") {
    throw notSerializable("a function");
  }
  if (typeof value === "symbol") {
    throw notSerializable("a symbol");
  }
}

function isContainer(value: unknown): value is object {
  return (
    Array.isArray(value) ||
    value instanceof Map ||
    value instanceof Set ||
    isPlainObject(value) ||
    isSignalValue(value)
  );
}

function childValues(value: object): unknown[] {
  if (Array.isArray(value)) {
    return Array.from({ length: value.length }, (_, index) => value[index]);
  }
  if (value instanceof Map) {
    return [...value.entries()].flat();
  }
  if (value instanceof Set) {
    return [...value.values()];
  }
  if (isSignalValue(value)) {
    return [value.value];
  }
  return Object.values(value as Record<string, unknown>);
}

function depthOf(value: unknown, seen: Set<object>): number {
  assertSerializableLeaf(value);
  if (!isContainer(value)) {
    if (
      typeof value === "object" &&
      value !== null &&
      !(value instanceof Date) &&
      !(value instanceof RegExp)
    ) {
      throw notSerializable("an object with a custom prototype");
    }
    return 0;
  }
  if (seen.has(value)) {
    return 0;
  }
  seen.add(value);
  const children = childValues(value);
  if (children.length === 0 && !isSignalValue(value)) {
    return 0;
  }
  return 1 + Math.max(0, ...children.map((child) => depthOf(child, seen)));
}

function plainJsonDepth(value: unknown, seen: Set<object>): number | null {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return 0;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) && !Object.is(value, -0) ? 0 : null;
  }
  if (Array.isArray(value)) {
    if (seen.has(value) || Object.hasOwn(value, "toJSON")) {
      return null;
    }
    if (Object.keys(value).length !== value.length) {
      return null;
    }
    seen.add(value);
    let depth = 0;
    for (const item of value) {
      const child = plainJsonDepth(item, seen);
      if (child === null) {
        return null;
      }
      depth = Math.max(depth, child);
    }
    return value.length === 0 ? 0 : depth + 1;
  }
  if (isPlainObject(value)) {
    if (seen.has(value) || Object.hasOwn(value, "toJSON")) {
      return null;
    }
    seen.add(value);
    const entries = Object.entries(value);
    let depth = 0;
    for (const [, item] of entries) {
      const child = plainJsonDepth(item, seen);
      if (child === null) {
        return null;
      }
      depth = Math.max(depth, child);
    }
    return entries.length === 0 ? 0 : depth + 1;
  }
  return null;
}

interface EncodeState {
  ids: Map<object, number>;
  nextId: number;
}

function encode(value: unknown, state: EncodeState): unknown {
  if (value === undefined) {
    return ["undef"];
  }
  if (typeof value === "bigint") {
    return ["bigint", value.toString()];
  }
  if (typeof value === "number" && (!Number.isFinite(value) || Object.is(value, -0))) {
    return ["num", Object.is(value, -0) ? "-0" : String(value)];
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date) {
    const time = value.getTime();
    if (Number.isNaN(time)) {
      throw createSerializeError("an invalid Date is not serializable");
    }
    return ["date", time];
  }
  if (value instanceof RegExp) {
    return ["regexp", value.source, value.flags];
  }
  if (isSignalValue(value)) {
    return ["signal", encode(value.value, state)];
  }
  const existing = state.ids.get(value);
  if (existing !== undefined) {
    return ["ref", existing];
  }
  const id = state.nextId;
  state.nextId += 1;
  state.ids.set(value, id);
  if (Array.isArray(value)) {
    return [
      "arr",
      id,
      Array.from({ length: value.length }, (_, index) =>
        encode(Object.hasOwn(value, index) ? value[index] : null, state),
      ),
    ];
  }
  if (value instanceof Map) {
    const flat: unknown[] = [];
    for (const [key, item] of value.entries()) {
      flat.push(encode(key, state), encode(item, state));
    }
    return ["map2", id, flat];
  }
  if (value instanceof Set) {
    return ["set", id, [...value.values()].map((item) => encode(item, state))];
  }
  const flat: unknown[] = [];
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    flat.push(key, encode(item, state));
  }
  return ["obj2", id, flat];
}

export function serialize(value: unknown, options: SerializeOptions = {}): string {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  assertMaxDepth(maxDepth);
  if (
    typeof value === "object" &&
    value !== null &&
    (Array.isArray(value) || isPlainObject(value))
  ) {
    const plainDepth = plainJsonDepth(value, new Set());
    if (plainDepth !== null) {
      if (plainDepth > maxDepth) {
        throw depthError(maxDepth);
      }
      return JSON.stringify(["json", value]);
    }
  }
  if (depthOf(value, new Set()) > maxDepth) {
    throw depthError(maxDepth);
  }
  return JSON.stringify(encode(value, { ids: new Map(), nextId: 0 }));
}
