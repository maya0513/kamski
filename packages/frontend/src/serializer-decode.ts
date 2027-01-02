import {
  assertMaxDepth,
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

function registerRef(state: DecodeState, node: unknown[], target: unknown): void {
  const id = containerId(node);
  if (state.refs.has(id)) {
    throw formatError();
  }
  state.refs.set(id, target);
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
  const keys = new Set<string>();
  for (let index = 0; index < items.length; index += 2) {
    if (typeof items[index] !== "string" || keys.has(items[index] as string)) {
      throw formatError();
    }
    keys.add(items[index] as string);
  }
  const inner = spendBudget(items, budget, state),
    target: Record<string, unknown> = {};
  registerRef(state, node, target);
  for (let index = 0; index < items.length; index += 2) {
    defineValue(target, items[index] as string, decode(items[index + 1], inner, state));
  }
  return target;
}

function decodePairObject(node: unknown[], budget: number, state: DecodeState): unknown {
  const items = itemsOf(node);
  const keys = new Set<string>();
  for (const entry of items) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      typeof entry[0] !== "string" ||
      keys.has(entry[0])
    ) {
      throw formatError();
    }
    keys.add(entry[0]);
  }
  const inner = spendBudget(items, budget, state),
    target: Record<string, unknown> = {};
  registerRef(state, node, target);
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
  registerRef(state, node, target);
  for (let index = 0; index < items.length; index += 2) {
    const key = decode(items[index], inner, state);
    if (target.has(key)) {
      throw formatError();
    }
    target.set(key, decode(items[index + 1], inner, state));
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
  registerRef(state, node, target);
  for (const entry of items as [unknown, unknown][]) {
    const key = decode(entry[0], inner, state);
    if (target.has(key)) {
      throw formatError();
    }
    target.set(key, decode(entry[1], inner, state));
  }
  return target;
}

function decodeArray(node: unknown[], budget: number, state: DecodeState): unknown {
  const items = itemsOf(node),
    inner = spendBudget(items, budget, state),
    target: unknown[] = [];
  registerRef(state, node, target);
  for (const item of items) {
    target.push(decode(item, inner, state));
  }
  return target;
}

function decodeSet(node: unknown[], budget: number, state: DecodeState): unknown {
  const items = itemsOf(node),
    inner = spendBudget(items, budget, state),
    target = new Set<unknown>();
  registerRef(state, node, target);
  for (const item of items) {
    const value = decode(item, inner, state);
    if (target.has(value)) {
      throw formatError();
    }
    target.add(value);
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
    /^(?:0|-?[1-9]\d*)$/u.test(node[1])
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
    Number.isInteger(node[1]) &&
    Math.abs(node[1]) <= 8_640_000_000_000_000
  ) {
    return new Date(node[1]);
  }
  if (
    tag === "regexp" &&
    node.length === 3 &&
    typeof node[1] === "string" &&
    typeof node[2] === "string"
  ) {
    try {
      return new RegExp(node[1], node[2]);
    } catch {
      throw formatError();
    }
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
  assertMaxDepth(maxDepth);
  return decode(JSON.parse(text) as unknown, maxDepth, {
    createSignal: options.createSignal,
    maxDepth,
    refs: new Map(),
  });
}
