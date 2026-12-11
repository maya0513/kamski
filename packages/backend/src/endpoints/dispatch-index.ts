import type { RouteEntry } from "./route-entry.ts";

export interface DispatchIndex {
  byFirstSegment: Map<string, RouteEntry[]>;
  paramFirst: RouteEntry[];
  root: RouteEntry[];
}

interface IndexedEntry {
  order: number;
  entry: RouteEntry;
}

const indexCache = new WeakMap<readonly RouteEntry[], DispatchIndex>();

function mergeByOrder(a: readonly IndexedEntry[], b: readonly IndexedEntry[]): RouteEntry[] {
  const merged: RouteEntry[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a[i] as IndexedEntry;
    const y = b[j] as IndexedEntry;
    if (x.order < y.order) {
      merged.push(x.entry);
      i += 1;
    } else {
      merged.push(y.entry);
      j += 1;
    }
  }
  for (; i < a.length; i += 1) {
    merged.push((a[i] as IndexedEntry).entry);
  }
  for (; j < b.length; j += 1) {
    merged.push((b[j] as IndexedEntry).entry);
  }
  return merged;
}

function buildIndex(routes: readonly RouteEntry[]): DispatchIndex {
  const staticFirst = new Map<string, IndexedEntry[]>(),
    paramFirst: IndexedEntry[] = [],
    root: RouteEntry[] = [];
  for (const [order, entry] of routes.entries()) {
    const [first] = entry.segments;
    if (first === undefined) {
      root.push(entry);
    } else if (first.kind === "static") {
      const list = staticFirst.get(first.value);
      if (list === undefined) {
        staticFirst.set(first.value, [{ entry, order }]);
      } else {
        list.push({ entry, order });
      }
    } else {
      paramFirst.push({ entry, order });
      if (first.kind === "rest") {
        root.push(entry);
      }
    }
  }
  const byFirstSegment = new Map<string, RouteEntry[]>();
  for (const [value, list] of staticFirst) {
    byFirstSegment.set(value, mergeByOrder(list, paramFirst));
  }
  return {
    byFirstSegment,
    paramFirst: paramFirst.map((indexed) => indexed.entry),
    root,
  };
}

export function dispatchIndexFor(routes: readonly RouteEntry[]): DispatchIndex {
  let index = indexCache.get(routes);
  if (index === undefined) {
    index = buildIndex(routes);
    indexCache.set(routes, index);
  }
  return index;
}

export function candidatesFromIndex(
  index: DispatchIndex,
  path: readonly string[],
): readonly RouteEntry[] {
  if (path.length === 0) {
    return index.root;
  }
  return index.byFirstSegment.get(path[0] as string) ?? index.paramFirst;
}
