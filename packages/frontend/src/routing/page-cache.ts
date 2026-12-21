import type { NormalizedPageCache } from "./load.ts";

export function cacheKeyFor(
  base: string,
  request: Request,
  declaration: NormalizedPageCache,
): string {
  if (declaration.varyQuery.length === 0 && declaration.varyHeaders.length === 0) {
    return base;
  }
  const queryAt = request.url.indexOf("?"),
    searchParams =
      declaration.varyQuery.length === 0
        ? null
        : new URLSearchParams(queryAt === -1 ? "" : request.url.slice(queryAt + 1));
  let key = base;
  if (searchParams !== null) {
    for (const name of declaration.varyQuery) {
      const values = searchParams.getAll(name);
      key += `\n${values.length}`;
      for (const value of values) {
        key += `\n${value.length}:${value}`;
      }
    }
  }
  for (const name of declaration.varyHeaders) {
    const value = request.headers.get(name);
    key += value === null ? "\n-" : `\n${value.length}:${value}`;
  }
  return key;
}

export function requestMayUseCache(request: Request, declaration: NormalizedPageCache): boolean {
  if (request.method !== "GET") {
    return false;
  }
  if (request.headers.get("authorization") !== null || request.headers.get("cookie") !== null) {
    return false;
  }
  if (!request.url.includes("?")) {
    return true;
  }
  return declaration.varyQuery.length > 0;
}
