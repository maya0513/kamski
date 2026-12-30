import {
  canonicalPathname,
  matchSegments,
  requestUrlParts,
  splitPath,
} from "@kamski-js/core/internal";
import type { RouteEntry } from "./route-entry.ts";

export interface MatchedEntry {
  entry: RouteEntry;
  params: Record<string, string | string[]>;
}

export interface DispatchIndex {
  match(request: Request): { canonical: string | null; matched: MatchedEntry[]; url: URL };
}

const indexes = new WeakMap<readonly RouteEntry[], DispatchIndex>();

export function dispatchIndexFor(routes: readonly RouteEntry[]): DispatchIndex {
  const cached = indexes.get(routes);
  if (cached !== undefined) {
    return cached;
  }
  const index: DispatchIndex = {
    match(request: Request) {
      const url = new URL(request.url);
      const parts = requestUrlParts(request.url);
      const segments = splitPath(parts.pathname);
      const matched: MatchedEntry[] = [];
      for (const entry of routes) {
        const params = matchSegments(entry.segments, segments);
        if (params !== null) {
          matched.push({ entry, params });
        }
      }
      const canonical = canonicalPathname(parts.pathname);
      return {
        canonical:
          canonical === parts.pathname || matched.length === 0
            ? null
            : `${canonical}${parts.search}`,
        matched,
        url,
      };
    },
  };
  indexes.set(routes, index);
  return index;
}
