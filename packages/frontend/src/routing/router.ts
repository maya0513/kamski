import {
  comparePatterns,
  matchSegments,
  parsePattern,
  patternsOverlap,
  splitPathname,
  type RouteParams,
} from "./route-pattern.ts";
export {
  matchPattern,
  parsePattern,
  patternsOverlap,
  type RouteSegment as Segment,
} from "./route-pattern.ts";
export type { RouteParams, RouteSegment } from "./route-pattern.ts";

export interface PatternEntry {
  pattern: string;
}

export function sortByPattern<T extends PatternEntry>(entries: readonly T[]): T[] {
  return [...entries].toSorted((a, b) => comparePatterns(a.pattern, b.pattern));
}

export interface RouterEntry<T> {
  pattern: string;
  value: T;
}

export interface RouterMatch<T> {
  params: RouteParams;
  pattern: string;
  value: T;
}

export interface Router<T> {
  match(pathname: string): RouterMatch<T> | null;
}

export function createRouter<T>(entries: readonly RouterEntry<T>[]): Router<T> {
  const routes = sortByPattern(entries).map((entry) => ({
    entry,
    segments: parsePattern(entry.pattern),
  }));
  return {
    match(pathname: string): RouterMatch<T> | null {
      const segments = splitPathname(pathname);
      for (const route of routes) {
        const params = matchSegments(route.segments, segments);
        if (params !== null) {
          return { params, pattern: route.entry.pattern, value: route.entry.value };
        }
      }
      return null;
    },
  };
}

export function assertNoEndpointConflicts(
  pagePatterns: readonly string[],
  endpoints: readonly { method: string; path: string }[],
): void {
  for (const endpoint of endpoints) {
    if (endpoint.method === "GET" || endpoint.method === "HEAD") {
      for (const pattern of pagePatterns) {
        if (patternsOverlap(pattern, endpoint.path)) {
          throw new Error(
            `route conflict: page ${pattern} overlaps endpoint ${endpoint.method} ${endpoint.path}`,
          );
        }
      }
    }
  }
}
