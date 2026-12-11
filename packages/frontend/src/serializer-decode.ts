import {
  checkedBoolean,
  checkedEntry,
  checkedEpochMs,
  checkedId,
  checkedItems,
  checkedString,
  decodeNumber,
  DEFAULT_MAX_DEPTH,
  invalidEncoded,
  SerializeError,
  SignalDeserializeError,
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

export function decodeEncoded(root: unknown, options?: DeserializeOptions): unknown {
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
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
