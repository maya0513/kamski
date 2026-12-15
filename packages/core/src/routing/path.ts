export type Segment =
  | { kind: "static"; value: string }
  | { kind: "param"; name: string }
  | { kind: "rest"; name: string };

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

function parseSegment(raw: string, path: string, names: Set<string>): Segment {
  if (raw.startsWith("[...") && raw.endsWith("]")) {
    const name = raw.slice(4, -1);
    if (!PARAM_NAME.test(name)) {
      throw new Error(
        `param name ${JSON.stringify(name)} in path ${path} must start with a letter or underscore and contain letters, digits, and underscores`,
      );
    }
    if (names.has(name)) {
      throw new Error(
        `param name "${name}" appears more than once in path ${path}: param names are unique within a path`,
      );
    }
    names.add(name);
    return { kind: "rest", name };
  }
  if (raw.startsWith("[") && raw.endsWith("]")) {
    const name = raw.slice(1, -1);
    if (!PARAM_NAME.test(name)) {
      throw new Error(
        `param name ${JSON.stringify(name)} in path ${path} must start with a letter or underscore and contain letters, digits, and underscores`,
      );
    }
    if (names.has(name)) {
      throw new Error(
        `param name "${name}" appears more than once in path ${path}: param names are unique within a path`,
      );
    }
    names.add(name);
    return { kind: "param", name };
  }
  if (raw.includes("[") || raw.includes("]")) {
    throw new Error(
      `segment ${JSON.stringify(raw)} in path ${path} is malformed: a param segment is [name] and a rest segment is [...name]`,
    );
  }
  return { kind: "static", value: raw };
}

export function isSafeReturnPath(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) {
    return false;
  }
  for (const ch of value) {
    const code = Number(ch.codePointAt(0));
    if (code <= 32 || code === 127 || ch === "\\") {
      return false;
    }
  }
  return true;
}

export function safeReturnPath(value: string | null | undefined, fallback: string): string {
  if (!isSafeReturnPath(fallback)) {
    throw new TypeError(
      `return path fallback must be a same-origin path: ${JSON.stringify(fallback)}`,
    );
  }
  return isSafeReturnPath(value) ? value : fallback;
}

export function withReturnPath(path: string, returnPath: string): string {
  if (!isSafeReturnPath(path)) {
    throw new TypeError(`path must be a same-origin path: ${JSON.stringify(path)}`);
  }
  if (!isSafeReturnPath(returnPath)) {
    return path;
  }
  const url = new URL(path, "http://kamski.invalid");
  if (url.pathname === new URL(returnPath, "http://kamski.invalid").pathname) {
    return path;
  }
  if (!url.searchParams.has("next")) {
    url.searchParams.set("next", returnPath);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export function optionalReturnPath(value: string | null | undefined): string | undefined {
  return isSafeReturnPath(value) ? value : undefined;
}

export function signInPath(
  path: string,
  returnPath: string,
  searchParams?: URLSearchParams | string,
): string {
  let search = "";
  if (typeof searchParams === "string") {
    search = searchParams.replace(/^\?/u, "");
  } else if (searchParams !== undefined) {
    search = searchParams.toString();
  }
  if (search === "") {
    return withReturnPath(path, returnPath);
  }
  const separator = returnPath.includes("?") ? "&" : "?";
  return withReturnPath(path, `${returnPath}${separator}${search}`);
}

export function parsePath(path: string): Segment[] {
  if (!path.startsWith("/")) {
    throw new Error(`path must start with "/": ${path}`);
  }
  const raws = path.split("/").filter((raw) => raw.length > 0),
    segments: Segment[] = [],
    names = new Set<string>();
  for (const [index, raw] of raws.entries()) {
    const segment = parseSegment(raw, path, names);
    if (segment.kind === "rest" && index !== raws.length - 1) {
      throw new Error(`rest segment [...${segment.name}] must be the last segment in path ${path}`);
    }
    segments.push(segment);
  }
  return segments;
}
