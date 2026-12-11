export class SerializeError extends Error {
  public constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SerializeError";
  }
}

export class SignalDeserializeError extends SerializeError {
  public constructor() {
    super("deserializing a signal requires a createSignal option");
    this.name = "SignalDeserializeError";
  }
}

export type Encoded =
  | string
  | number
  | boolean
  | null
  | ["undef"]
  | ["num", "NaN" | "Infinity" | "-Infinity" | "-0"]
  | ["bigint", string]
  | ["date", number]
  | ["regexp", string, string]
  | ["ref", number]
  | ["arr", number, Encoded[]]
  | ["obj", number, [string, Encoded][]]
  | ["map", number, [Encoded, Encoded][]]
  | ["set", number, Encoded[]]
  | ["signal", Encoded];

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

export function checkedEpochMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw invalidEncoded();
  }
  return value;
}

export function invalidEncoded(): SerializeError {
  return new SerializeError("invalid encoded value");
}

export function checkedString(value: unknown): string {
  if (typeof value !== "string") {
    throw invalidEncoded();
  }
  return value;
}

export function checkedBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw invalidEncoded();
  }
  return value;
}

export function decodeNumber(value: unknown): number {
  if (value === "-0") {
    return -0;
  }
  if (value === "NaN") {
    return Number.NaN;
  }
  if (value === "Infinity") {
    return Infinity;
  }
  if (value === "-Infinity") {
    return -Infinity;
  }
  if (typeof value === "number") {
    return value;
  }
  throw invalidEncoded();
}

export function checkedId(id: unknown): number {
  if (typeof id !== "number" || !Number.isInteger(id) || id < 0) {
    throw invalidEncoded();
  }
  return id;
}

export function checkedItems(items: unknown): unknown[] {
  if (!Array.isArray(items)) {
    throw invalidEncoded();
  }
  return items;
}

export function checkedEntry(entry: unknown): unknown[] {
  if (!Array.isArray(entry)) {
    throw invalidEncoded();
  }
  return entry;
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
