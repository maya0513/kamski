import {
  isRecord,
  normalizeRelativePath as normalizePath,
  unknownKeyOf,
} from "@kamski-js/core/internal";

export function assertConfigRecord(
  label: string,
  value: unknown,
): asserts value is Record<string, unknown> {
  if (!isRecord(value)) {
    throw new TypeError(`kamski config: ${label} must be an object`);
  }
}

export function assertConfigKnownKeys(
  labelPrefix: string,
  value: Record<string, unknown>,
  known: ReadonlySet<string>,
): void {
  const key = unknownKeyOf(value, known);
  if (key !== undefined) {
    throw new Error(
      `kamski config: unknown key "${labelPrefix}${key}": known keys are ${[...known].join(", ")}`,
    );
  }
}

export function normalizeRelativePath(label: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(`kamski config: ${label} must be a string`);
  }
  return normalizePath(`kamski config: ${label}`, value);
}
