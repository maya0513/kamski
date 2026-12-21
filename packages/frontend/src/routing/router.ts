import {
  matchSegments,
  parsePattern,
  splitPathname,
  type RouteMatch,
  type RouteSegment,
} from "./route-pattern.ts";

export { matchPattern, parsePattern, type RouteMatch, type RouteSegment } from "./route-pattern.ts";

interface PreparedRoute<T> {
  pattern: string;
  value: T;
  segments: RouteSegment[];
}

interface CandidateIndex<T> {
  bySecondSegment: Map<string, PreparedRoute<T>[]>;
  fallback: PreparedRoute<T>[];
  empty: boolean;
}

interface RouterIndex<T> {
  byFirstSegment: Map<string, CandidateIndex<T>>;
  paramFirst: CandidateIndex<T>;
  root: CandidateIndex<T>;
}

function candidateIndex<T>(routes: readonly PreparedRoute<T>[]): CandidateIndex<T> {
  const bySecondSegment = new Map<string, PreparedRoute<T>[]>(),
    fallback: PreparedRoute<T>[] = [];
  for (const route of routes) {
    const [, second] = route.segments;
    if (second?.kind === "static") {
      const list = bySecondSegment.get(second.value);
      if (list === undefined) {
        bySecondSegment.set(second.value, [route]);
      } else {
        list.push(route);
      }
    } else {
      fallback.push(route);
    }
  }
  return { bySecondSegment, fallback, empty: routes.length === 0 };
}

function buildRouterIndex<T>(prepared: readonly PreparedRoute<T>[]): RouterIndex<T> {
  const staticFirst = new Map<string, PreparedRoute<T>[]>(),
    paramFirst: PreparedRoute<T>[] = [],
    root: PreparedRoute<T>[] = [];
  for (const route of prepared) {
    const [first] = route.segments;
    if (first === undefined) {
      root.push(route);
    } else if (first.kind === "static") {
      const list = staticFirst.get(first.value);
      if (list === undefined) {
        staticFirst.set(first.value, [route]);
      } else {
        list.push(route);
      }
    } else {
      paramFirst.push(route);
      if (first.kind === "rest") {
        root.push(route);
      }
    }
  }
  const byFirstSegment = new Map<string, CandidateIndex<T>>();
  for (const [value, routes] of staticFirst) {
    byFirstSegment.set(value, candidateIndex(routes));
  }
  return {
    byFirstSegment,
    paramFirst: candidateIndex(paramFirst),
    root: candidateIndex(root),
  };
}

export function createRouter<T>(routes: { pattern: string; value: T }[]): Router<T> {
  const prepared = routes
    .map((route) => ({ ...route, segments: parsePattern(route.pattern) }))
    .toSorted((x, y) => compareSegments(x, y));
  const index = buildRouterIndex(prepared);
  const exactStatic = new Map<string, PreparedRoute<T>>();
  for (const route of prepared) {
    let canonicalPath = "";
    let allStatic = route.segments.length > 0;
    for (const segment of route.segments) {
      if (segment.kind === "static") {
        canonicalPath += `/${segment.value}`;
      } else {
        allStatic = false;
      }
    }
    if (
      (route.pattern === "/" || (allStatic && route.pattern === canonicalPath)) &&
      !exactStatic.has(route.pattern)
    ) {
      exactStatic.set(route.pattern, route);
    }
  }
  const findIn = (candidates: CandidateIndex<T>, parts: string[]): RouteMatch<T> | null => {
    if (candidates.empty) {
      return null;
    }
    const matching =
      parts.length < 2 ? undefined : candidates.bySecondSegment.get(parts[1] as string);
    if (matching !== undefined) {
      for (const route of matching) {
        const params = matchSegments(route.segments, parts);
        if (params !== null) {
          return { params, pattern: route.pattern, value: route.value };
        }
      }
    }
    for (const route of candidates.fallback) {
      const params = matchSegments(route.segments, parts);
      if (params !== null) {
        return { params, pattern: route.pattern, value: route.value };
      }
    }
    return null;
  };
  return {
    match(pathname: string): RouteMatch<T> | null {
      if (!pathname.includes("%")) {
        const exact = exactStatic.get(pathname);
        if (exact !== undefined) {
          return { params: {}, pattern: exact.pattern, value: exact.value };
        }
      }
      const parts = splitPathname(pathname);
      if (parts.length === 0) {
        return findIn(index.root, parts);
      }
      const staticFirst = index.byFirstSegment.get(parts[0] as string);
      if (staticFirst !== undefined) {
        const found = findIn(staticFirst, parts);
        if (found !== null) {
          return found;
        }
      }
      return findIn(index.paramFirst, parts);
    },
  };
}

function segmentRank(segment: RouteSegment | undefined): number {
  if (segment === undefined) {
    return 1.5;
  }
  if (segment.kind === "static") {
    return 3;
  }
  if (segment.kind === "param") {
    return 2;
  }
  return 1;
}

function compareSegments(
  x: { pattern: string; segments: readonly RouteSegment[] },
  y: { pattern: string; segments: readonly RouteSegment[] },
): number {
  const len = Math.max(x.segments.length, y.segments.length);
  for (let i = 0; i < len; i += 1) {
    const diff = segmentRank(y.segments[i]) - segmentRank(x.segments[i]);
    if (diff !== 0) {
      return diff;
    }
  }
  if (x.pattern < y.pattern) {
    return -1;
  }
  if (x.pattern > y.pattern) {
    return 1;
  }
  return 0;
}

export function sortByPattern<T extends { pattern: string }>(items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, segments: parsePattern(item.pattern) }))
    .toSorted((x, y) =>
      compareSegments(
        { pattern: x.item.pattern, segments: x.segments },
        { pattern: y.item.pattern, segments: y.segments },
      ),
    )
    .map(({ item }) => item);
}

export interface Router<T> {
  match(pathname: string): RouteMatch<T> | null;
}

function segmentsOverlap(sa: readonly RouteSegment[], sb: readonly RouteSegment[]): boolean {
  let i = 0;
  for (;;) {
    const x = sa[i],
      y = sb[i];
    if (x === undefined && y === undefined) {
      return true;
    }
    if (x?.kind === "rest" || y?.kind === "rest") {
      return true;
    }
    if (x === undefined || y === undefined) {
      return false;
    }
    if (x.kind === "static" && y.kind === "static" && x.value !== y.value) {
      return false;
    }
    i += 1;
  }
}

export function patternsOverlap(a: string, b: string): boolean {
  return segmentsOverlap(parsePattern(a), parsePattern(b));
}

export function assertNoEndpointConflicts(
  pages: readonly string[],
  endpoints: readonly { method: string; path: string }[],
): void {
  let parsedPages: { pattern: string; segments: RouteSegment[] }[] | null = null;
  for (const endpoint of endpoints) {
    if (endpoint.method === "GET" || endpoint.method === "HEAD") {
      parsedPages ??= pages.map((pattern) => ({ pattern, segments: parsePattern(pattern) }));
      const endpointSegments = parsePattern(endpoint.path);
      for (const page of parsedPages) {
        if (segmentsOverlap(page.segments, endpointSegments)) {
          throw new Error(
            `route conflict: page ${page.pattern} overlaps endpoint ${endpoint.method} ${endpoint.path}`,
          );
        }
      }
    }
  }
}

function patternDepth(pattern: string): number {
  return pattern.split("/").filter((segment) => segment !== "").length;
}

interface LayoutDepth {
  depth: number;
  layoutPattern: string;
}

const layoutDepthCache = new WeakMap<string[], LayoutDepth[]>();

export function layoutPatternsFor(layoutPatterns: string[], pattern: string): string[] {
  let sorted = layoutDepthCache.get(layoutPatterns);
  if (sorted === undefined) {
    sorted = layoutPatterns
      .map((layoutPattern) => ({ depth: patternDepth(layoutPattern), layoutPattern }))
      .toSorted((a, b) => a.depth - b.depth);
    layoutDepthCache.set(layoutPatterns, sorted);
  }
  const out: string[] = [];
  for (const { layoutPattern } of sorted) {
    if (
      layoutPattern === "/" ||
      pattern === layoutPattern ||
      pattern.startsWith(`${layoutPattern}/`)
    ) {
      out.push(layoutPattern);
    }
  }
  return out;
}
