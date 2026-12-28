import { firstPathSegment } from "./escape.ts";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function assertKnownKeys(
  value: Record<string, unknown>,
  known: readonly string[],
  prefix: string,
): void {
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) {
      const named = prefix === "" ? key : `${prefix}.${key}`;
      throw new Error(`unknown key "${named}": known keys are ${known.join(", ")}`);
    }
  }
}

const RESERVED_FIRST_SEGMENTS = new Set([".git", ".kamski", "node_modules"]);

export function normalizeRelativePath(
  name: string,
  value: unknown,
  allowNodeModules = false,
): string {
  if (typeof value !== "string") {
    throw new TypeError(`${name} must be a string`);
  }
  if (value.startsWith("/") || value.includes("\\") || /^[A-Za-z]:/u.test(value)) {
    throw new Error(`${name} must be a relative path: ${value}`);
  }
  const segments = value.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.includes("..")) {
    throw new Error(`${name} must not contain ".." segments: ${value}`);
  }
  if (segments.length === 0) {
    throw new Error(`${name} must not be empty`);
  }
  const first = firstPathSegment(segments.join("/"));
  if (RESERVED_FIRST_SEGMENTS.has(first) && !(allowNodeModules && first === "node_modules")) {
    throw new Error(`${name} must not be inside ${first}: ${value}`);
  }
  return segments.join("/");
}

export function nonEmptyString(name: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  if (value === "") {
    throw new Error(`${name} must be a non-empty string`);
  }
  return value;
}

export function pathsOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
