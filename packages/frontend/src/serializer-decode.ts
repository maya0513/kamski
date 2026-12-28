import {
  createSerializeError,
  createSignalDeserializeError,
  DEFAULT_MAX_DEPTH,
  depthError,
  formatError,
  type DeserializeOptions,
} from "./serializer-format.ts";

interface DecodeState {
  createSignal: ((inner: unknown) => unknown) | undefined;
  maxDepth: number;
  refs: Map<number, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkJsonDepth(value: unknown, budget: number, state: DecodeState): void {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return;
    }
    if (budget < 1) {
      throw depthError(state.maxDepth);
    }
    for (const item of value) {
      checkJsonDepth(item, budget - 1, state);
    }
    return;
  }
  if (isRecord(value)) {
    const entries = Object.values(value);
    if (entries.length === 0) {
      return;
    }
    if (budget < 1) {
      throw depthError(state.maxDepth);
    }
    for (const item of entries) {
      checkJsonDepth(item, budget - 1, state);
    }
  }
}

function containerId(node: unknown[]): number {
  const [, id] = node;
  if (typeof id !== "number" || !Number.isInteger(id) || id < 0) {
    throw formatError();
  }
  return id;
}

function itemsOf(node: unknown[]): unknown[] {
  const items = node.at(2);
  if (node.length !== 3 || !Array.isArray(items)) {
    throw formatError();
  }
  return items;
}

function spendBudget(items: unknown[], budget: number, state: DecodeState): number {
  if (items.length === 0) {
    return budget;
  }
  if (budget < 1) {
    throw depthError(state.maxDepth);
  }
  return budget - 1;
}

function defineValue(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

function decodeFlatObject(node: unknown[], budget: number, state: DecodeState): unknown {
  const items = itemsOf(node);
  if (items.length % 2 !== 0) {
    throw formatError();
  }
  for (let index = 0; index < items.length; index += 2) {
    if (typeof items[index] !== "string") {
      throw formatError();
    }
  }
  const inner = spendBudget(items, budget, state),
    target: Record<string, unknown> = {};
  state.refs.set(containerId(node), target);
  for (let index = 0; index < items.length; index += 2) {
    defineValue(target, items[index] as string, decode(items[index + 1], inner, state));
  }
  return target;
}

function decodePairObject(node: unknown[], budget: number, state: DecodeState): unknown {
  const items = itemsOf(node);
  for (const entry of items) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string") {
      throw formatError();
    }
  }
  const inner = spendBudget(items, budget, state),
    target: Record<string, unknown> = {};
  state.refs.set(containerId(node), target);
  for (const entry of items as [string, unknown][]) {
    defineValue(target, entry[0], decode(entry[1], inner, state));
  }
  return target;
}

function decodeFlatMap(node: unknown[], budget: number, state: DecodeState): unknown {
  const items = itemsOf(node);
  if (items.length % 2 !== 0) {
    throw formatError();
  }
  const inner = spendBudget(items, budget, state),
    target = new Map();
  state.refs.set(containerId(node), target);
  for (let index = 0; index < items.length; index += 2) {
    target.set(decode(items[index], inner, state), decode(items[index + 1], inner, state));
  }
  return target;
}

function decodePairMap(node: unknown[], budget: number, state: DecodeState): unknown {
  const items = itemsOf(node);
  for (const entry of items) {
    if (!Array.isArray(entry) || entry.length !== 2) {
      throw formatError();
    }
  }
  const inner = spendBudget(items, budget, state),
    target = new Map();
  state.refs.set(containerId(node), target);
  for (const entry of items as [unknown, unknown][]) {
    target.set(decode(entry[0], inner, state), decode(entry[1], inner, state));
  }
  return target;
}

function decodeArray(node: unknown[], budget: number, state: DecodeState): unknown {
  const items = itemsOf(node),
    inner = spendBudget(items, budget, state),
    target: unknown[] = [];
  state.refs.set(containerId(node), target);
  for (const item of items) {
    target.push(decode(item, inner, state));
  }
  return target;
}

function decodeSet(node: unknown[], budget: number, state: DecodeState): unknown {
  const items = itemsOf(node),
    inner = spendBudget(items, budget, state),
    target = new Set<unknown>();
  state.refs.set(containerId(node), target);
  for (const item of items) {
    target.add(decode(item, inner, state));
  }
  return target;
}

function decodeSpecialNumber(node: unknown[]): number {
  if (node[1] === "NaN") {
    return Number.NaN;
  }
  if (node[1] === "Infinity") {
    return Infinity;
  }
  if (node[1] === "-Infinity") {
    return -Infinity;
  }
  if (node[1] === "-0") {
    return -0;
  }
  throw formatError();
}

function decodeRef(node: unknown[], state: DecodeState): unknown {
  const [, id] = node;
  if (typeof id !== "number" || !Number.isInteger(id) || id < 0) {
    throw formatError();
  }
  if (!state.refs.has(id)) {
    throw createSerializeError(`encoded ref ${id} names no earlier value`);
  }
  return state.refs.get(id);
}

function decodeSignal(node: unknown[], budget: number, state: DecodeState): unknown {
  if (state.createSignal === undefined) {
    throw createSignalDeserializeError();
  }
  if (budget < 1) {
    throw depthError(state.maxDepth);
  }
  return state.createSignal(decode(node[1], budget - 1, state));
}

function decodeScalarLeaf(node: unknown[], tag: unknown): unknown {
  if (tag === "undef" && node.length === 1) {
    return undefined;
  }
  if (
    tag === "bigint" &&
    node.length === 2 &&
    typeof node[1] === "string" &&
    /^-?\d+$/u.test(node[1])
  ) {
    return BigInt(node[1]);
  }
  if (tag === "num" && node.length === 2) {
    return decodeSpecialNumber(node);
  }
  if (
    tag === "date" &&
    node.length === 2 &&
    typeof node[1] === "number" &&
    Number.isInteger(node[1])
  ) {
    return new Date(node[1]);
  }
  if (
    tag === "regexp" &&
    node.length === 3 &&
    typeof node[1] === "string" &&
    typeof node[2] === "string"
  ) {
    return new RegExp(node[1], node[2]);
  }
  throw formatError();
}

function decodeLeaf(node: unknown[], budget: number, state: DecodeState): unknown {
  const [tag] = node;
  if (tag === "ref" && node.length === 2) {
    return decodeRef(node, state);
  }
  if (tag === "signal" && node.length === 2) {
    return decodeSignal(node, budget, state);
  }
  if (tag === "json" && node.length === 2 && (Array.isArray(node[1]) || isRecord(node[1]))) {
    checkJsonDepth(node[1], budget, state);
    return node[1];
  }
  return decodeScalarLeaf(node, tag);
}

function decode(node: unknown, budget: number, state: DecodeState): unknown {
  if (
    node === null ||
    typeof node === "string" ||
    typeof node === "boolean" ||
    typeof node === "number"
  ) {
    return node;
  }
  if (!Array.isArray(node) || typeof node[0] !== "string") {
    throw formatError();
  }
  switch (node[0]) {
    case "arr": {
      return decodeArray(node, budget, state);
    }
    case "obj2": {
      return decodeFlatObject(node, budget, state);
    }
    case "obj": {
      return decodePairObject(node, budget, state);
    }
    case "map2": {
      return decodeFlatMap(node, budget, state);
    }
    case "map": {
      return decodePairMap(node, budget, state);
    }
    case "set": {
      return decodeSet(node, budget, state);
    }
    default: {
      return decodeLeaf(node, budget, state);
    }
  }
}

export function deserialize(text: string, options: DeserializeOptions = {}): unknown {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  if (maxDepth < 0) {
    throw depthError(maxDepth);
  }
  return decode(JSON.parse(text) as unknown, maxDepth, {
    createSignal: options.createSignal,
    maxDepth,
    refs: new Map(),
  });
}
