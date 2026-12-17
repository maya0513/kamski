import {
  checkedEpochMs,
  checkedId,
  checkedItems,
  checkedString,
  decodeNumber,
  DEFAULT_MAX_DEPTH,
  invalidEncoded,
  createSerializeError,
  createSignalDeserializeError,
} from "./serializer-format.ts";

export interface DeserializeOptions {
  maxDepth?: number;
  createSignal?: ((value: unknown) => unknown) | undefined;
}

interface DecodeCtx {
  refs: unknown[];
  maxDepth: number;
  createSignal: ((value: unknown) => unknown) | undefined;
  decode(node: unknown, depth: number): unknown;
}

function checkedFlatItems(items: unknown): unknown[] {
  const checked = checkedItems(items);
  if (checked.length % 2 !== 0) {
    throw invalidEncoded();
  }
  return checked;
}

function assignObjectValue(obj: Record<string, unknown>, key: string, decoded: unknown): void {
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

function decodePlainJson(value: unknown, depth: number, maxDepth: number): unknown {
  if (typeof value !== "object" || value === null) {
    throw invalidEncoded();
  }
  const stack: unknown[] = [value],
    depths: number[] = [depth];
  while (stack.length > 0) {
    const current = stack.pop(),
      currentDepth = depths.pop() as number;
    if (currentDepth > maxDepth) {
      throw createSerializeError(
        `encoded nesting exceeds the serializer max depth of ${maxDepth}: raise maxDepth to decode it`,
      );
    }
    if (Array.isArray(current)) {
      for (const item of current) {
        stack.push(item);
        depths.push(currentDepth + 1);
      }
    } else if (typeof current === "object" && current !== null) {
      const record = current as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        stack.push(record[key]);
        depths.push(currentDepth + 1);
      }
    }
  }
  return value;
}

function decodeContainer(node: unknown[], depth: number, ctx: DecodeCtx): unknown {
  switch (node[0]) {
    case "json": {
      return decodePlainJson(node[1], depth, ctx.maxDepth);
    }
    case "signal": {
      if (ctx.createSignal === undefined) {
        throw createSignalDeserializeError();
      }
      return ctx.createSignal(ctx.decode(node[1], depth + 1));
    }
    case "ref": {
      const id = checkedId(node[1]),
        found = ctx.refs[id];
      if (found === undefined) {
        throw createSerializeError(
          `encoded ref ${id} names no earlier value: the payload was not produced by serialize(), or it was truncated`,
        );
      }
      return found;
    }
    case "arr": {
      const items = checkedItems(node[2]);
      const arr: unknown[] = [];
      arr.length = items.length;
      ctx.refs[checkedId(node[1])] = arr;
      let index = 0;
      for (const item of items) {
        arr[index] = ctx.decode(item, depth + 1);
        index += 1;
      }
      return arr;
    }
    case "obj": {
      const obj: Record<string, unknown> = {};
      ctx.refs[checkedId(node[1])] = obj;
      for (const rawEntry of checkedItems(node[2])) {
        const entry = checkedItems(rawEntry);
        assignObjectValue(obj, checkedString(entry[0]), ctx.decode(entry[1], depth + 1));
      }
      return obj;
    }
    case "obj2": {
      const obj: Record<string, unknown> = {};
      ctx.refs[checkedId(node[1])] = obj;
      const items = checkedFlatItems(node[2]);
      for (let index = 0; index < items.length; index += 2) {
        assignObjectValue(
          obj,
          checkedString(items[index]),
          ctx.decode(items[index + 1], depth + 1),
        );
      }
      return obj;
    }
    case "map": {
      const map = new Map();
      ctx.refs[checkedId(node[1])] = map;
      for (const rawEntry of checkedItems(node[2])) {
        const entry = checkedItems(rawEntry);
        map.set(ctx.decode(entry[0], depth + 1), ctx.decode(entry[1], depth + 1));
      }
      return map;
    }
    case "map2": {
      const map = new Map();
      ctx.refs[checkedId(node[1])] = map;
      const items = checkedFlatItems(node[2]);
      for (let index = 0; index < items.length; index += 2) {
        map.set(ctx.decode(items[index], depth + 1), ctx.decode(items[index + 1], depth + 1));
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

export function decodeEncoded(root: unknown, options?: DeserializeOptions): unknown {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const ctx: DecodeCtx = {
    createSignal: options?.createSignal,
    decode(node: unknown, depth: number): unknown {
      if (depth > maxDepth) {
        throw createSerializeError(
          `encoded nesting exceeds the serializer max depth of ${maxDepth}: raise maxDepth to decode it`,
        );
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
        case "undef": {
          return undefined;
        }
        case "num": {
          return decodeNumber(node[1]);
        }
        case "bigint": {
          return BigInt(checkedString(node[1]));
        }
        case "date": {
          return new Date(checkedEpochMs(node[1]));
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
