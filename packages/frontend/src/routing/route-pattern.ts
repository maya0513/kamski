export type RouteSegment =
  | { kind: "static"; value: string }
  | { kind: "param"; name: string }
  | { kind: "rest"; name: string };

export interface RouteMatch<T> {
  value: T;
  pattern: string;
  params: Record<string, string | string[]>;
}

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

export function parsePattern(pattern: string): RouteSegment[] {
  if (!pattern.startsWith("/")) {
    throw new Error(`route pattern must start with "/": ${pattern}`);
  }
  const rawSegments = pattern.split("/").filter((s) => s.length > 0),
    segments: RouteSegment[] = [],
    seen = new Set<string>();
  for (const [index, raw] of rawSegments.entries()) {
    if (raw.startsWith("[...") && raw.endsWith("]")) {
      const name = raw.slice(4, -1);
      assertParamName(name, pattern);
      if (index !== rawSegments.length - 1) {
        throw new Error(`rest segment [...${name}] must be the last segment in pattern ${pattern}`);
      }
      assertFresh(seen, name, pattern);
      segments.push({ kind: "rest", name });
    } else if (raw.startsWith("[") && raw.endsWith("]")) {
      const name = raw.slice(1, -1);
      assertParamName(name, pattern);
      assertFresh(seen, name, pattern);
      segments.push({ kind: "param", name });
    } else if (raw.includes("[") || raw.includes("]")) {
      throw new Error(
        `segment ${JSON.stringify(raw)} in pattern ${pattern} is malformed: a param segment is [name] and a rest segment is [...name]`,
      );
    } else {
      segments.push({ kind: "static", value: raw });
    }
  }
  return segments;
}

function assertParamName(name: string, pattern: string): void {
  if (!PARAM_NAME.test(name)) {
    throw new Error(
      `param name ${JSON.stringify(name)} in pattern ${pattern} must start with a letter or underscore and contain letters, digits, and underscores`,
    );
  }
}

function assertFresh(seen: Set<string>, name: string, pattern: string): void {
  if (seen.has(name)) {
    throw new Error(
      `param name "${name}" appears more than once in pattern ${pattern}: param names are unique within a pattern`,
    );
  }
  seen.add(name);
}

export function splitPathname(pathname: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i <= pathname.length; i += 1) {
    if (i === pathname.length || pathname[i] === "/") {
      if (i > start) {
        out.push(decode(pathname.slice(start, i)));
      }
      start = i + 1;
    }
  }
  return out;
}

const INVALID_ESCAPE = /%(?![0-9A-Fa-f]{2})/u;

function decode(part: string): string {
  if (!part.includes("%")) {
    return part;
  }
  if (INVALID_ESCAPE.test(part)) {
    return part;
  }
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

function hasControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) {
      return true;
    }
  }
  return false;
}

export function matchSegments(
  segments: RouteSegment[],
  parts: string[],
): Record<string, string | string[]> | null {
  let params: Record<string, string | string[]> | null = null;
  let i = 0;
  for (const segment of segments) {
    if (segment.kind === "rest") {
      const rest = parts.slice(i);
      if (rest.some((part) => hasControl(part))) {
        return null;
      }
      params ??= Object.create(null) as Record<string, string | string[]>;
      params[segment.name] = rest;
      return params;
    }
    const part = parts[i];
    if (part === undefined) {
      return null;
    }
    if (segment.kind === "static") {
      if (part !== segment.value) {
        return null;
      }
    } else {
      if (hasControl(part)) {
        return null;
      }
      params ??= Object.create(null) as Record<string, string | string[]>;
      params[segment.name] = part;
    }
    i += 1;
  }
  return i === parts.length ? (params ?? {}) : null;
}

export function matchPattern(
  pattern: string,
  pathname: string,
): Record<string, string | string[]> | null {
  return matchSegments(parsePattern(pattern), splitPathname(pathname));
}
