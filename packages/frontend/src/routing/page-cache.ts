import type { NormalizedPageCache } from "./load.ts";

export interface PageCacheRequestOptions {
  nonceSource?: boolean | undefined;
}

export function requestMayUseCache(
  request: Request,
  declaration: NormalizedPageCache,
  options: PageCacheRequestOptions = {},
): boolean {
  if (options.nonceSource === true) {
    return false;
  }
  if (request.method !== "GET") {
    return false;
  }
  if (request.headers.has("cookie") || request.headers.has("authorization")) {
    return false;
  }
  const cacheControl = request.headers.get("cache-control");
  if (cacheControl !== null && /(?:^|,)\s*(?:no-cache|no-store)\b/iu.test(cacheControl)) {
    return false;
  }
  if (declaration.varyQuery.length === 0) {
    const queryIndex = request.url.indexOf("?");
    if (queryIndex !== -1 && request.url.length > queryIndex + 1) {
      return false;
    }
  }
  return true;
}

export function responseMayBeCached(response: Response): boolean {
  if (response.status !== 200) {
    return false;
  }
  if (response.headers.has("set-cookie")) {
    return false;
  }
  const cacheControl = response.headers.get("cache-control");
  if (cacheControl !== null && /(?:^|,)\s*(?:no-store|private)\b/iu.test(cacheControl)) {
    return false;
  }
  const policy = response.headers.get("content-security-policy");
  if (policy?.includes("'nonce-") === true) {
    return false;
  }
  return true;
}

export function cacheKeyFor(
  base: string,
  request: Request,
  declaration: NormalizedPageCache,
): string {
  let key = base;
  if (declaration.varyQuery.length > 0) {
    const queryIndex = request.url.indexOf("?"),
      params = new URLSearchParams(queryIndex === -1 ? "" : request.url.slice(queryIndex + 1));
    for (const name of declaration.varyQuery) {
      const values = params.getAll(name);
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
