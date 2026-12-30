export type RouteSegment =
  | { kind: "static"; value: string }
  | { kind: "param"; name: string }
  | { kind: "rest"; name: string };

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const CONTROL = /[\u0000-\u001F\u007F]/u;

export function canonicalPathname(pathname: string): string {
  const segments = pathname.split("/").filter((segment) => segment !== "");
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
}

export function parsePattern(pattern: string): RouteSegment[] {
  if (typeof pattern !== "string" || !pattern.startsWith("/")) {
    throw new Error(`route pattern "${pattern}" must start with "/"`);
  }
  if (canonicalPathname(pattern) !== pattern) {
    throw new Error(
      `route pattern "${pattern}" is not canonical: write it without a trailing slash or consecutive slashes`,
    );
  }
  const rawSegments = pattern.split("/").filter((segment) => segment !== "");
  const segments: RouteSegment[] = [],
    names = new Set<string>();
  for (const [index, raw] of rawSegments.entries()) {
    if (!raw.includes("[") && !raw.includes("]")) {
      segments.push({ kind: "static", value: raw });
    } else {
      const rest = /^\[\.\.\.(?<name>[^\]]*)\]$/u.exec(raw),
        param = /^\[(?<name>[^\]]*)\]$/u.exec(raw),
        match = rest ?? param;
      if (match === null) {
        throw new Error(`route pattern segment "${raw}" is malformed: write [name] or [...name]`);
      }
      const name = raw.slice(rest === null ? 1 : 4, -1);
      if (!PARAM_NAME.test(name)) {
        throw new Error(
          `route pattern param "${name}" must start with a letter or underscore and contain only letters, digits, and underscores`,
        );
      }
      if (names.has(name)) {
        throw new Error(`route pattern param "${name}" appears more than once in "${pattern}"`);
      }
      names.add(name);
      if (rest === null) {
        segments.push({ kind: "param", name });
      } else {
        if (index !== rawSegments.length - 1) {
          throw new Error(`rest segment "[...${name}]" must be the last segment of "${pattern}"`);
        }
        segments.push({ kind: "rest", name });
      }
    }
  }
  return segments;
}

export function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function splitPathname(pathname: string): string[] {
  return pathname
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => decodePathSegment(segment));
}

type SegmentParams<Segment extends string> = Segment extends `[...${infer Name}]`
  ? Record<Name, string[]>
  : Segment extends `[${infer Name}]`
    ? Record<Name, string>
    : unknown;

type PathParams<Path extends string> = Path extends `${infer Head}/${infer Tail}`
  ? SegmentParams<Head> & PathParams<Tail>
  : SegmentParams<Path>;

export type RouteParams<Path extends string = string> = string extends Path
  ? Record<string, string | string[]>
  : PathParams<Path>;

export function matchSegments(
  pattern: readonly RouteSegment[],
  segments: readonly string[],
): RouteParams | null {
  const params: RouteParams = {};
  for (const [index, segment] of pattern.entries()) {
    if (segment.kind === "rest") {
      const rest = segments.slice(index);
      if (rest.some((part) => CONTROL.test(part))) {
        return null;
      }
      Object.defineProperty(params, segment.name, {
        configurable: true,
        enumerable: true,
        value: [...rest],
        writable: true,
      });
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
      if (CONTROL.test(value)) {
        return null;
      }
      Object.defineProperty(params, segment.name, {
        configurable: true,
        enumerable: true,
        value,
        writable: true,
      });
    }
  }
  return segments.length === pattern.length ? params : null;
}

export function matchPattern(pattern: string, pathname: string): RouteParams | null {
  return matchSegments(parsePattern(pattern), splitPathname(pathname));
}

function segmentRank(segment: RouteSegment | undefined): number {
  if (segment === undefined) {
    return 2;
  }
  if (segment.kind === "static") {
    return 0;
  }
  return segment.kind === "param" ? 1 : 3;
}

export function comparePatterns(a: string, b: string): number {
  const aSegments = parsePattern(a),
    bSegments = parsePattern(b),
    length = Math.max(aSegments.length, bSegments.length);
  for (let index = 0; index < length; index += 1) {
    const rank = segmentRank(aSegments[index]) - segmentRank(bSegments[index]);
    if (rank !== 0) {
      return rank;
    }
  }
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

export function patternsOverlap(a: string, b: string): boolean {
  const aSegments = parsePattern(a),
    bSegments = parsePattern(b);
  const overlap = (index: number): boolean => {
    const aSegment = aSegments[index],
      bSegment = bSegments[index];
    if (aSegment?.kind === "rest" || bSegment?.kind === "rest") {
      return true;
    }
    if (aSegment === undefined || bSegment === undefined) {
      return aSegment === bSegment;
    }
    if (
      aSegment.kind === "static" &&
      bSegment.kind === "static" &&
      aSegment.value !== bSegment.value
    ) {
      return false;
    }
    return overlap(index + 1);
  };
  return overlap(0);
}
