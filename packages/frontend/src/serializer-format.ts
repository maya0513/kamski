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

export const DEFAULT_MAX_DEPTH = 512;
