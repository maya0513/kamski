import type { Segment } from "./path.ts";
import type { Schema } from "@kamski-js/validation";

const INVALID_ESCAPE = /%(?![0-9A-Fa-f]{2})/u;

function hasControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) {
      return true;
    }
  }
  return false;
}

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
): Record<string, string | string[]> | null {
  let params: Record<string, string | string[]> | null = null;
  let i = 0;
  for (const segment of pattern) {
    if (segment.kind === "rest") {
      const rest = path.slice(i);
      if (rest.some((part) => hasControl(part))) {
        return null;
      }
      params ??= Object.create(null) as Record<string, string | string[]>;
      params[segment.name] = rest;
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
      if (hasControl(actual)) {
        return null;
      }
      params ??= Object.create(null) as Record<string, string | string[]>;
      params[segment.name] = actual;
    }
    i += 1;
  }
  return i === path.length ? (params ?? {}) : null;
}

const NO_ARRAY_KEYS: ReadonlySet<string> = new Set();

export function arrayFieldKeys(schema: Schema<unknown>): ReadonlySet<string> {
  const { description } = schema;
  if (description?.kind !== "object") {
    return NO_ARRAY_KEYS;
  }
  const keys = new Set<string>();
  for (const [key, field] of Object.entries(description.shape)) {
    const inner = field.kind === "optional" ? field.inner : field;
    if (
      inner.kind === "array" ||
      (inner.kind === "union" && inner.options.some((option) => option.kind === "array"))
    ) {
      keys.add(key);
    }
  }
  return keys.size === 0 ? NO_ARRAY_KEYS : keys;
}

export function queryRecord(
  search: string,
  arrayKeys: ReadonlySet<string> = NO_ARRAY_KEYS,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = Object.create(null) as Record<
    string,
    string | string[]
  >;
  for (const [key, value] of new URLSearchParams(search)) {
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

export interface RequestUrlParts {
  pathname: string;
  search: string;
}

const SPECIAL_SCHEME_PREFIXES: readonly (readonly [string, number])[] = [
  ["http://", 7],
  ["https://", 8],
  ["ws://", 5],
  ["wss://", 6],
];

export function requestUrlParts(rawUrl: string): RequestUrlParts {
  const matched = SPECIAL_SCHEME_PREFIXES.find(([prefix]) => rawUrl.startsWith(prefix));
  if (matched !== undefined) {
    const [, authorityStart] = matched,
      slash = rawUrl.indexOf("/", authorityStart);
    let authorityClean = slash > authorityStart;
    for (let i = authorityStart; authorityClean && i < slash; i += 1) {
      const ch = rawUrl[i];
      authorityClean = ch !== "?" && ch !== "#" && ch !== "\\";
    }
    if (authorityClean) {
      const question = rawUrl.indexOf("?", slash),
        hash = rawUrl.indexOf("#", slash);
      if (hash !== -1 && (question === -1 || hash < question)) {
        return { pathname: rawUrl.slice(slash, hash), search: "" };
      }
      if (question === -1) {
        return { pathname: rawUrl.slice(slash), search: "" };
      }
      return {
        pathname: rawUrl.slice(slash, question),
        search: rawUrl.slice(question, hash === -1 ? rawUrl.length : hash),
      };
    }
  }
  const url = new URL(rawUrl);
  return { pathname: url.pathname, search: url.search };
}
