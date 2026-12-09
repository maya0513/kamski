import type { Segment } from "./path.ts";
import type { Schema } from "../validation/schema.ts";

const INVALID_ESCAPE = /%(?![0-9A-Fa-f]{2})/u;

function decodeSegment(segment: string): string {
  if (!segment.includes("%")) {
    return segment;
  }
  if (INVALID_ESCAPE.test(segment)) {
    return segment;
  }
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function splitPath(pathname: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i <= pathname.length; i += 1) {
    if (i === pathname.length || pathname[i] === "/") {
      if (i > start) {
        out.push(decodeSegment(pathname.slice(start, i)));
      }
      start = i + 1;
    }
  }
  return out;
}

export function matchSegments(
  pattern: readonly Segment[],
  path: readonly string[],
): Record<string, string> | null {
  let params: Record<string, string> | null = null;
  let i = 0;
  for (const segment of pattern) {
    if (segment.kind === "rest") {
      params ??= {};
      params[segment.name] = path.slice(i).join("/");
      return params;
    }
    const actual = path[i];
    if (actual === undefined) {
      return null;
    }
    if (segment.kind === "static") {
      if (segment.value !== actual) {
        return null;
      }
    } else {
      params ??= {};
      params[segment.name] = actual;
    }
    i += 1;
  }
  return i === path.length ? (params ?? {}) : null;
}

const NO_ARRAY_KEYS: ReadonlySet<string> = new Set();

const arrayKeysCache = new WeakMap<Schema<unknown>, ReadonlySet<string>>();

export function arrayFieldKeys(schema: Schema<unknown>): ReadonlySet<string> {
  const cached = arrayKeysCache.get(schema);
  if (cached !== undefined) {
    return cached;
  }
  const keys = computeArrayFieldKeys(schema);
  arrayKeysCache.set(schema, keys);
  return keys;
}

function computeArrayFieldKeys(schema: Schema<unknown>): ReadonlySet<string> {
  const { description } = schema;
  if (description?.kind !== "object") {
    return NO_ARRAY_KEYS;
  }
  const keys = new Set<string>();
  for (const [key, field] of Object.entries(description.shape)) {
    const inner = field.kind === "optional" ? field.inner : field;
    if (inner.kind === "array") {
      keys.add(key);
    }
  }
  return keys.size === 0 ? NO_ARRAY_KEYS : keys;
}

export function queryRecord(
  url: URL,
  arrayKeys: ReadonlySet<string> = NO_ARRAY_KEYS,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of url.searchParams) {
    if (arrayKeys.has(key)) {
      const existing = out[key];
      if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        out[key] = [value];
      }
    } else if (!Object.hasOwn(out, key)) {
      out[key] = value;
    }
  }
  return out;
}
