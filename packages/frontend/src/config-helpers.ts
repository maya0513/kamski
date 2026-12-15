import { isRecord } from "@kamski-js/core/internal";

export function assertConfigRecord(
  label: string,
  value: unknown,
): asserts value is Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`kamski config: ${label} must be an object`);
  }
}

export function assertConfigKnownKeys(
  label: string,
  value: Record<string, unknown>,
  known: ReadonlySet<string>,
): void {
  for (const key of Object.keys(value)) {
    if (!known.has(key)) {
      throw new Error(
        `kamski config: unknown key "${label}${key}": known keys are ${[...known].join(", ")}`,
      );
    }
  }
}

export function normalizeRelativePath(label: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(`kamski config: ${label} must be a string`);
  }
  if (value.startsWith("/") || value.includes("\\") || /^[A-Za-z]:/u.test(value)) {
    throw new Error(`kamski config: ${label} must be a relative path: ${value}`);
  }
  if (value.split("/").includes("..")) {
    throw new Error(`kamski config: ${label} must not contain ".." segments: ${value}`);
  }
  const normalized = value
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".")
    .join("/");
  if (normalized.length === 0) {
    throw new Error(`kamski config: ${label} must not be empty`);
  }
  return normalized;
}
