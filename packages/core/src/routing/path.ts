export type Segment =
  | { kind: "static"; value: string }
  | { kind: "param"; name: string }
  | { kind: "rest"; name: string };

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

export function parsePath(path: string): Segment[] {
  if (typeof path !== "string") {
    throw new TypeError('path must be a string starting with "/"');
  }
  if (!path.startsWith("/")) {
    throw new Error('path must start with "/"');
  }
  if (path === "/") {
    return [];
  }
  const rawSegments = path.slice(1).split("/");
  const segments: Segment[] = [];
  const names = new Set<string>();
  for (const [index, raw] of rawSegments.entries()) {
    if (raw === "") {
      throw new Error(`path segment in "${path}" must not be empty`);
    }
    if (!raw.includes("[") && !raw.includes("]")) {
      segments.push({ kind: "static", value: raw });
    } else {
      segments.push(parseParamSegment({ count: rawSegments.length, index, names, path, raw }));
    }
  }
  return segments;
}

function parseParamSegment(args: {
  count: number;
  index: number;
  names: Set<string>;
  path: string;
  raw: string;
}): Segment {
  const { count, index, names, path, raw } = args;
  const rest = /^\[\.\.\.(?<name>[^\]]*)\]$/u.exec(raw);
  const param = /^\[(?<name>[^\]]*)\]$/u.exec(raw);
  const match = rest ?? param;
  if (match === null) {
    throw new Error(`path segment "${raw}" is malformed: write [name] or [...name]`);
  }
  const name = raw.slice(rest === null ? 1 : 4, -1);
  if (!PARAM_NAME.test(name)) {
    throw new Error(
      `path param "${name}" must start with a letter or underscore and contain only letters, digits, and underscores`,
    );
  }
  if (names.has(name)) {
    throw new Error(`path param "${name}" appears more than once in "${path}"`);
  }
  names.add(name);
  if (rest === null) {
    return { kind: "param", name };
  }
  if (index !== count - 1) {
    throw new Error(`rest segment "[...${name}]" must be the last segment of "${path}"`);
  }
  return { kind: "rest", name };
}

function hasControlChar(value: string): boolean {
  for (const char of value) {
    if (char <= "\u001F" || char === "\u007F") {
      return true;
    }
  }
  return false;
}

export function isSafeReturnPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.includes("\\") &&
    !value.includes(" ") &&
    !hasControlChar(value)
  );
}

export function safeReturnPath(value: unknown, fallback: string): string {
  if (typeof fallback !== "string") {
    throw new TypeError("return path fallback must be a same-origin path string");
  }
  if (!isSafeReturnPath(fallback)) {
    throw new Error("return path fallback must be a same-origin path");
  }
  return isSafeReturnPath(value) ? value : fallback;
}

export function optionalReturnPath(value: unknown): string | undefined {
  return isSafeReturnPath(value) ? value : undefined;
}

export function withReturnPath(path: string, returnPath: unknown): string {
  if (typeof path !== "string") {
    throw new TypeError("path must be a same-origin path string");
  }
  if (!isSafeReturnPath(path)) {
    throw new Error("path must be a same-origin path");
  }
  if (!isSafeReturnPath(returnPath)) {
    return path;
  }
  const hashIndex = path.indexOf("#");
  const base = hashIndex === -1 ? path : path.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : path.slice(hashIndex);
  const queryIndex = base.indexOf("?");
  const pathname = queryIndex === -1 ? base : base.slice(0, queryIndex);
  const query = queryIndex === -1 ? "" : base.slice(queryIndex + 1);
  const returnEnd = returnPath.search(/[?#]/u);
  const returnPathname = returnEnd === -1 ? returnPath : returnPath.slice(0, returnEnd);
  if (returnPathname === pathname) {
    return path;
  }
  const params = new URLSearchParams(query);
  if (params.has("next")) {
    return path;
  }
  params.set("next", returnPath);
  return `${pathname}?${params.toString()}${hash}`;
}

export function signInPath(
  signIn: string,
  currentPath: string,
  search?: string | URLSearchParams,
): string {
  let query = "";
  if (search instanceof URLSearchParams) {
    query = search.toString();
  } else if (typeof search === "string") {
    query = search.startsWith("?") ? search.slice(1) : search;
  }
  let target = currentPath;
  if (query !== "") {
    target += `${target.includes("?") ? "&" : "?"}${query}`;
  }
  return withReturnPath(signIn, target);
}
