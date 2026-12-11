import {
  checkedBoolean,
  checkedEntry,
  checkedId,
  checkedItems,
  checkedString,
  decodeNumber,
  invalidEncoded,
  SerializeError,
  type Encoded,
} from "./serializer-format.ts";

export function encodeNumber(v: number): Encoded {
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
  return v;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function legacyToEncoded(value: unknown, depth: number, maxDepth: number): Encoded {
  if (depth > maxDepth) {
    throw new SerializeError(`max depth ${maxDepth} exceeded`);
  }
  if (!isRecord(value) || !("$" in value)) {
    throw invalidEncoded();
  }
  switch (value.$) {
    case "null": {
      return null;
    }
    case "undef": {
      return ["undef"];
    }
    case "num": {
      return encodeNumber(decodeNumber(value.v));
    }
    case "str": {
      return checkedString(value.v);
    }
    case "bool": {
      return checkedBoolean(value.v);
    }
    case "bigint": {
      return ["bigint", checkedString(value.v)];
    }
    case "date": {
      return ["date", new Date(checkedString(value.v)).getTime()];
    }
    case "regexp": {
      const pair = checkedItems(value.v);
      return ["regexp", checkedString(pair[0]), checkedString(pair[1])];
    }
    case "ref": {
      return ["ref", checkedId(value.id)];
    }
    case "arr": {
      return [
        "arr",
        checkedId(value.id),
        checkedItems(value.items).map((item) => legacyToEncoded(item, depth + 1, maxDepth)),
      ];
    }
    case "obj": {
      return [
        "obj",
        checkedId(value.id),
        checkedItems(value.entries).map((rawEntry): [string, Encoded] => {
          const entry = checkedEntry(rawEntry);
          return [checkedString(entry[0]), legacyToEncoded(entry[1], depth + 1, maxDepth)];
        }),
      ];
    }
    case "map": {
      return [
        "map",
        checkedId(value.id),
        checkedItems(value.entries).map((rawEntry): [Encoded, Encoded] => {
          const entry = checkedEntry(rawEntry);
          return [
            legacyToEncoded(entry[0], depth + 1, maxDepth),
            legacyToEncoded(entry[1], depth + 1, maxDepth),
          ];
        }),
      ];
    }
    case "set": {
      return [
        "set",
        checkedId(value.id),
        checkedItems(value.items).map((item) => legacyToEncoded(item, depth + 1, maxDepth)),
      ];
    }
    case "signal": {
      return ["signal", legacyToEncoded(value.v, depth + 1, maxDepth)];
    }
    default: {
      throw invalidEncoded();
    }
  }
}
