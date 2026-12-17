export type SerializeError = Error & {
  readonly kind: "serialize" | "signal-deserialize";
};

export type SignalDeserializeError = Error & {
  readonly kind: "signal-deserialize";
  readonly name: "SignalDeserializeError";
};

export function createSerializeError(message: string, options?: ErrorOptions): SerializeError {
  return Object.assign(new Error(message, options), {
    kind: "serialize" as const,
    name: "SerializeError",
  });
}

export function createSignalDeserializeError(): SignalDeserializeError {
  return Object.assign(new Error("deserializing a signal requires a createSignal option"), {
    kind: "signal-deserialize" as const,
    name: "SignalDeserializeError" as const,
  });
}

export function isSerializeError(error: unknown): error is SerializeError {
  return (
    error instanceof Error &&
    "kind" in error &&
    (error.kind === "serialize" || error.kind === "signal-deserialize")
  );
}

export function isSignalDeserializeError(error: unknown): error is SignalDeserializeError {
  return error instanceof Error && "kind" in error && error.kind === "signal-deserialize";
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
  | ["obj2", number, (string | Encoded)[]]
  | ["map", number, [Encoded, Encoded][]]
  | ["map2", number, Encoded[]]
  | ["set", number, Encoded[]]
  | ["signal", Encoded]
  | ["json", unknown];

export function checkedEpochMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw invalidEncoded();
  }
  return value;
}

export function invalidEncoded(): SerializeError {
  return createSerializeError(
    "encoded value does not match the serializer format: the payload was not produced by serialize(), or it was truncated",
  );
}

export function checkedString(value: unknown): string {
  if (typeof value !== "string") {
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
  throw invalidEncoded();
}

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

export const DEFAULT_MAX_DEPTH = 512;
