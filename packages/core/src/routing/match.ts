import type { Schema, SchemaDescription } from "@kamski-js/validation";
import type { Segment } from "./path.ts";

export type { Segment } from "./path.ts";

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function canonicalPathname(pathname: string): string {
  const segments = pathname.split("/").filter((segment) => segment !== "");
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
}

export function splitPath(pathname: string): string[] {
  return pathname
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => decodeSegment(segment));
}

function hasControlChar(value: string): boolean {
  for (const char of value) {
    if (char <= "\u001F" || char === "\u007F") {
      return true;
    }
  }
  return false;
}

function setOwnValue(
  target: Record<string, string | string[]>,
  key: string,
  value: string | string[],
): void {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

export function matchSegments(
  pattern: readonly Segment[],
  segments: readonly string[],
): Record<string, string | string[]> | null {
  const params: Record<string, string | string[]> = {};
  for (const [index, segment] of pattern.entries()) {
    if (segment.kind === "rest") {
      const rest = segments.slice(index);
      if (rest.some((part) => hasControlChar(part))) {
        return null;
      }
      setOwnValue(params, segment.name, [...rest]);
      return params;
    }
    const value = segments[index];
    if (value === undefined) {
      return null;
    }
    if (segment.kind === "static") {
      if (value !== segment.value) {
        return null;
      }
    } else {
      if (hasControlChar(value)) {
        return null;
      }
      setOwnValue(params, segment.name, value);
    }
  }
  return segments.length === pattern.length ? params : null;
}

function descriptionIsArray(description: SchemaDescription): boolean {
  if (description.kind === "array") {
    return true;
  }
  if (description.kind === "optional") {
    return descriptionIsArray(description.inner);
  }
  if (description.kind === "union") {
    return description.options.some((option) => descriptionIsArray(option));
  }
  return false;
}

export function arrayFieldKeys(schema: Schema<unknown>): Set<string> {
  const keys = new Set<string>();
  const { description } = schema;
  if (description?.kind !== "object") {
    return keys;
  }
  for (const [name, field] of Object.entries(description.shape)) {
    if (descriptionIsArray(field)) {
      keys.add(name);
    }
  }
  return keys;
}

export function queryRecord(
  search: string,
  arrayKeys: ReadonlySet<string> = new Set(),
): Record<string, string | string[]> {
  const record: Record<string, string | string[]> = {};
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  for (const [key, value] of params) {
    if (arrayKeys.has(key)) {
      const existing = Object.hasOwn(record, key) ? record[key] : undefined;
      if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        setOwnValue(record, key, [value]);
      }
    } else if (!Object.hasOwn(record, key)) {
      setOwnValue(record, key, value);
    }
  }
  return record;
}

export function requestUrlParts(raw: string): { pathname: string; search: string } {
  const schemeEnd = raw.indexOf("://");
  const scheme = raw.slice(0, Math.max(0, schemeEnd));
  const afterScheme = raw.slice(schemeEnd + 3);
  const pathStart = afterScheme.indexOf("/");
  const authority = pathStart === -1 ? afterScheme : afterScheme.slice(0, pathStart);
  const valid =
    (scheme === "http" || scheme === "https" || scheme === "ws" || scheme === "wss") &&
    pathStart !== -1 &&
    authority !== "" &&
    !/[?#\\]/u.test(authority);
  if (!valid) {
    const url = new URL(raw);
    return { pathname: url.pathname, search: url.search };
  }
  const rest = afterScheme.slice(pathStart);
  const hashIndex = rest.indexOf("#");
  const withoutHash = hashIndex === -1 ? rest : rest.slice(0, hashIndex);
  const queryIndex = withoutHash.indexOf("?");
  if (queryIndex === -1) {
    return { pathname: withoutHash, search: "" };
  }
  return {
    pathname: withoutHash.slice(0, queryIndex),
    search: withoutHash.slice(queryIndex),
  };
}
