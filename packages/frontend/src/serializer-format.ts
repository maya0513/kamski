export interface SerializeOptions {
  maxDepth?: number | undefined;
}

export interface DeserializeOptions {
  createSignal?: ((inner: unknown) => unknown) | undefined;
  maxDepth?: number | undefined;
}

export const DEFAULT_MAX_DEPTH = 100;

export const FORMAT_ERROR_MESSAGE =
  "encoded value does not match the serializer format: the payload was not produced by serialize(), or it was truncated";

export type SerializeError = Error & { kind: "serialize" | "signal-deserialize" };

export function createSerializeError(message: string, cause?: unknown): SerializeError {
  const error = new Error(message, cause === undefined ? undefined : { cause }) as SerializeError;
  error.name = "SerializeError";
  error.kind = "serialize";
  return error;
}

export function createSignalDeserializeError(): SerializeError {
  const error = new Error(
    "deserializing a signal requires a createSignal option",
  ) as SerializeError;
  error.name = "SignalDeserializeError";
  error.kind = "signal-deserialize";
  return error;
}

function errorKind(error: unknown): unknown {
  if (error instanceof Error) {
    return (error as { kind?: unknown }).kind;
  }
  return undefined;
}

export function isSerializeError(error: unknown): error is SerializeError {
  const kind = errorKind(error);
  return kind === "serialize" || kind === "signal-deserialize";
}

export function isSignalDeserializeError(error: unknown): error is SerializeError {
  return errorKind(error) === "signal-deserialize";
}

export function assertMaxDepth(maxDepth: number): void {
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw createSerializeError("serializer maxDepth must be a non-negative integer");
  }
}

export function depthError(maxDepth: number): SerializeError {
  return createSerializeError(`encoded nesting exceeds the serializer max depth of ${maxDepth}`);
}

export function formatError(): SerializeError {
  return createSerializeError(FORMAT_ERROR_MESSAGE);
}

const SIGNAL_BRAND = Symbol.for("preact-signals");

export function isSignalValue(value: unknown): value is { value: unknown } {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { brand?: unknown }).brand === SIGNAL_BRAND
  );
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
