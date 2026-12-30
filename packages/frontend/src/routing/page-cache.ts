import type { CacheInvalidationTarget } from "@kamski-js/core";
import { cacheTagTemplateOf } from "@kamski-js/core/internal";
import type { NormalizedPageCache } from "./load.ts";
import type { RouteParams } from "./route-pattern.ts";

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

export function expandCacheTags(
  pattern: string,
  tags: readonly string[],
  params: RouteParams,
): string[] {
  const expanded: string[] = [];
  for (const tag of tags) {
    const value = tag.replaceAll(
      /\{(?<name>[A-Za-z_][A-Za-z0-9_]*)\}/gu,
      (_match, name: string) => {
        const param = params[name];
        if (param === undefined) {
          throw new Error(
            `cache for ${pattern} tag ${tag} needs param ${name} and the route supplied none`,
          );
        }
        return Array.isArray(param) ? param.join("/") : param;
      },
    );
    if (value.length > 128) {
      throw new Error(`cache for ${pattern} must expand tags to at most 128 characters`);
    }
    if (!expanded.includes(value)) {
      expanded.push(value);
    }
  }
  return expanded;
}

export function assertDeclaredInvalidation(args: {
  endpoints: readonly {
    invalidates: readonly CacheInvalidationTarget[] | ((args: never) => unknown) | undefined;
    method: string;
    path: string;
  }[];
  hasPages: boolean;
  knownTemplates: readonly string[];
}): void {
  for (const endpoint of args.endpoints) {
    const { invalidates } = endpoint;
    const context = `endpoint ${endpoint.method} ${endpoint.path}`;
    if (typeof invalidates === "function") {
      if (!args.hasPages) {
        throw new Error(
          `${context} declares cache invalidation but this app has no pages: declare invalidates: [] in a backend-only app`,
        );
      }
    } else if (invalidates !== undefined && invalidates.length > 0) {
      if (!args.hasPages) {
        throw new Error(
          `${context} declares cache invalidation but this app has no pages: declare invalidates: [] in a backend-only app`,
        );
      }
      for (const target of invalidates) {
        const template = cacheTagTemplateOf(target);
        if (!args.knownTemplates.includes(template)) {
          throw new Error(
            `${context} invalidates the cache tag ${template} but no page cache declares it: declare it in a page cache tags list or fix the tag`,
          );
        }
      }
    }
  }
}
