import type { CacheInvalidationTarget, CacheTag } from "@kamski-js/core";
import { isCacheTag, isCacheTagTarget, resolveCacheTagTargets } from "@kamski-js/core/internal";
import { isRecord } from "../config-helpers.ts";
import { firstCodePoint } from "../escape.ts";
export { expandCacheTags } from "./page-cache.ts";

export interface LoadContext<
  Ctx = unknown,
  Locale extends string = string,
  Params = Record<never, never>,
  SearchParams = Record<never, never>,
> {
  ctx: Ctx;
  locale: Locale;
  params: Params;
  pathname: string;
  request: Request;
  searchParams: SearchParams;
}

export interface ClientLoadContext<
  Locale extends string = string,
  Params = Record<never, never>,
  SearchParams = Record<never, never>,
> {
  locale: Locale;
  params: Params;
  pathname: string;
  searchParams: SearchParams;
  signal: AbortSignal;
}

const RESULT_BRAND = Symbol.for("kamski.loadResult");
export interface RedirectResult {
  kamskiLoadResult: "redirect";
  status: number;
  url: string;
  [RESULT_BRAND]: "redirect";
}

export interface NotFoundResult {
  kamskiLoadResult: "notfound";
  [RESULT_BRAND]: "notfound";
}

export interface CacheTaggedResult<Props> {
  kamskiLoadResult: "cache-tags";
  props: Props;
  tags: readonly CacheInvalidationTarget[];
  [RESULT_BRAND]: "cache-tags";
}

export type LoadResult<Props extends object = object> =
  | Props
  | RedirectResult
  | NotFoundResult
  | CacheTaggedResult<Props>;

export type LoadFunction<
  Ctx = unknown,
  Locale extends string = string,
  Params = Record<never, never>,
  SearchParams = Record<never, never>,
> = (context: LoadContext<Ctx, Locale, Params, SearchParams>) => LoadResult | Promise<LoadResult>;

export type ClientLoadResult<Props extends object = object> =
  | Props
  | RedirectResult
  | NotFoundResult;

export type ClientLoadFunction<
  Locale extends string = string,
  Params = Record<never, never>,
  SearchParams = Record<never, never>,
> = (
  context: ClientLoadContext<Locale, Params, SearchParams>,
) => ClientLoadResult | Promise<ClientLoadResult>;

type UnwrapLoadResult<Result> =
  Result extends CacheTaggedResult<infer Props>
    ? Props
    : Exclude<Result, RedirectResult | NotFoundResult>;

export type LoadProps<Load> = Load extends (...args: never[]) => infer Result
  ? UnwrapLoadResult<Awaited<Result>>
  : never;

export type ClientLoadProps<Load> = LoadProps<Load>;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
function hasControlOrSpace(value: string): boolean {
  for (const char of value) {
    const code = firstCodePoint(char);
    if (code <= 32 || code === 127 || char === "\\") {
      return true;
    }
  }
  return false;
}

export function redirect(url: string, status = 302): RedirectResult {
  if (typeof url !== "string") {
    throw new TypeError("redirect url must be non-empty without controls, spaces, or backslashes");
  }
  if (url === "" || hasControlOrSpace(url)) {
    throw new Error("redirect url must be non-empty without controls, spaces, or backslashes");
  }
  if (typeof status !== "number") {
    throw new TypeError(`redirect status must be 301, 302, 303, 307, or 308: ${String(status)}`);
  }
  if (!REDIRECT_STATUSES.has(status)) {
    throw new Error(`redirect status must be 301, 302, 303, 307, or 308: ${status}`);
  }
  return { kamskiLoadResult: "redirect", status, url, [RESULT_BRAND]: "redirect" };
}

export function notFound(): NotFoundResult {
  return { kamskiLoadResult: "notfound", [RESULT_BRAND]: "notfound" };
}

export function withCacheTags<Props>(
  props: Props,
  tags: readonly CacheInvalidationTarget[],
): CacheTaggedResult<Props> {
  return { kamskiLoadResult: "cache-tags", props, tags: [...tags], [RESULT_BRAND]: "cache-tags" };
}

function brandOf(value: unknown): unknown {
  if (typeof value === "object" && value !== null) {
    return Reflect.get(value, RESULT_BRAND) as unknown;
  }
  return undefined;
}

export function isRedirectResult(value: unknown): value is RedirectResult {
  return brandOf(value) === "redirect";
}

export function isNotFoundResult(value: unknown): value is NotFoundResult {
  return brandOf(value) === "notfound";
}

export function isCacheTaggedResult(value: unknown): value is CacheTaggedResult<unknown> {
  return brandOf(value) === "cache-tags";
}

export function isPropsObject(value: unknown): value is Record<string, unknown> {
  return isRecord(value);
}

const RESERVED_PROPS_KEYS = ["params", "request", "searchParams", "kamskiLoadResult"];

function assertProps(pattern: string, props: unknown): Record<string, unknown> {
  if (!isPropsObject(props)) {
    throw new TypeError(
      `load for ${pattern} must return a props object, redirect(), notFound(), or withCacheTags()`,
    );
  }
  for (const key of RESERVED_PROPS_KEYS) {
    if (Object.hasOwn(props, key)) {
      throw new Error(
        `load for ${pattern} must not return the reserved keys "params", "request", "searchParams", or "kamskiLoadResult" in props`,
      );
    }
  }
  return props;
}

export type LoadOutcome =
  | { cacheTags: string[]; kind: "props"; props: Record<string, unknown> }
  | { kind: "redirect"; status: number; url: string }
  | { kind: "notfound" };

export function validateCacheTags(pattern: string, tags: readonly unknown[]): string[] {
  return resolveCacheTagTargets(`cache for ${pattern}`, tags);
}

function declaredCacheTagTemplates(pattern: string, tags: readonly unknown[]): string[] {
  if (tags.length > 32) {
    throw new Error(`cache for ${pattern} must list at most 32 cache tags: ${tags.length}`);
  }
  const templates: string[] = [];
  for (const tag of tags) {
    if (isCacheTagTarget(tag)) {
      throw new TypeError(
        `cache for ${pattern} must declare tags with defineCacheTag(), not filled cache tag targets`,
      );
    }
    if (!isCacheTag(tag)) {
      throw new TypeError(
        `cache for ${pattern} must declare tags with defineCacheTag(), not string tags`,
      );
    }
    if (!templates.includes(tag.template)) {
      templates.push(tag.template);
    }
  }
  return templates;
}

export function resolveLoadOutcome(pattern: string, result: unknown): LoadOutcome {
  if (isRedirectResult(result)) {
    return { kind: "redirect", status: result.status, url: result.url };
  }
  if (isNotFoundResult(result)) {
    return { kind: "notfound" };
  }
  if (isCacheTaggedResult(result)) {
    return {
      cacheTags: validateCacheTags(pattern, result.tags),
      kind: "props",
      props: assertProps(pattern, result.props),
    };
  }
  return { cacheTags: [], kind: "props", props: assertProps(pattern, result) };
}

export type ClientLoadOutcome =
  | { kind: "props"; props: Record<string, unknown> }
  | { kind: "redirect"; url: string }
  | { kind: "notfound" };

export function resolveClientLoadOutcome(pattern: string, result: unknown): ClientLoadOutcome {
  if (isRedirectResult(result)) {
    return { kind: "redirect", url: result.url };
  }
  if (isNotFoundResult(result)) {
    return { kind: "notfound" };
  }
  if (isCacheTaggedResult(result)) {
    throw new Error(
      `load for ${pattern} returned withCacheTags(): cache tags apply to server-rendered pages only`,
    );
  }
  return { kind: "props", props: assertProps(pattern, result) };
}

export interface PageCacheDeclaration {
  tags?: readonly CacheTag[] | undefined;
  ttlSeconds: number;
  varyHeaders?: readonly string[] | undefined;
  varyQuery?: readonly string[] | undefined;
}

export interface NormalizedPageCache {
  tags: string[];
  ttlMs: number;
  varyHeaders: string[];
  varyQuery: string[];
}

const MAX_TTL_SECONDS = 30 * 24 * 3600;
const CREDENTIAL_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;

function routeParamNames(pattern: string): Set<string> {
  const names = new Set<string>();
  for (const segment of pattern.split("/")) {
    const match = /^\[(?:\.\.\.)?(?<name>[A-Za-z_][A-Za-z0-9_]*)\]$/u.exec(segment);
    if (match?.groups?.name !== undefined) {
      names.add(match.groups.name);
    }
  }
  return names;
}

function validateTagTemplates(pattern: string, tags: readonly string[]): void {
  const params = routeParamNames(pattern);
  for (const tag of tags) {
    let rest = tag;
    for (;;) {
      const open = rest.indexOf("{"),
        close = rest.indexOf("}");
      if (open === -1 && close === -1) {
        break;
      }
      if (open === -1 || close === -1 || close < open) {
        throw new Error(`cache for ${pattern} must write tag placeholders as {param}: ${tag}`);
      }
      const name = rest.slice(open + 1, close);
      if (name === "" || name.includes("{") || name.includes("}")) {
        throw new Error(`cache for ${pattern} must write tag placeholders as {param}: ${tag}`);
      }
      if (!params.has(name)) {
        throw new Error(
          `cache for ${pattern} must name route params in tag placeholders: ${tag} names {${name}}`,
        );
      }
      rest = rest.slice(close + 1);
    }
  }
}

function validateVaryQuery(pattern: string, value: unknown): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new TypeError(`cache for ${pattern} must declare varyQuery as an array of strings`);
  }
  if (value.length > 32) {
    throw new Error(`cache for ${pattern} must declare at most 32 varyQuery entries`);
  }
  const names: string[] = [];
  for (const name of value) {
    if (typeof name !== "string") {
      throw new TypeError(`cache for ${pattern} must use non-empty string varyQuery names`);
    }
    if (name === "" || name.length > 128) {
      throw new Error(
        `cache for ${pattern} must use non-empty string varyQuery names of at most 128 characters`,
      );
    }
    if (!names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

function validateVaryHeaders(pattern: string, value: unknown): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new TypeError(`cache for ${pattern} must declare varyHeaders as an array of strings`);
  }
  if (value.length > 32) {
    throw new Error(`cache for ${pattern} must declare at most 32 varyHeaders entries`);
  }
  const names: string[] = [];
  for (const name of value) {
    if (typeof name !== "string" || !HEADER_NAME.test(name)) {
      throw new TypeError(`cache for ${pattern} must use header names in varyHeaders`);
    }
    const lower = name.toLowerCase();
    if (CREDENTIAL_HEADERS.has(lower)) {
      throw new Error(`cache for ${pattern} must not vary on the ${lower} header`);
    }
    if (!names.includes(lower)) {
      names.push(lower);
    }
  }
  return names;
}

export function normalizePageCache(
  pattern: string,
  declaration: PageCacheDeclaration,
): NormalizedPageCache {
  const value: unknown = declaration;
  if (!isRecord(value)) {
    throw new TypeError(`cache for ${pattern} must be an object`);
  }
  if (typeof value.ttlSeconds !== "number") {
    throw new TypeError(
      `cache for ${pattern} must declare a positive finite ttlSeconds of at most 30 days`,
    );
  }
  if (
    !Number.isFinite(value.ttlSeconds) ||
    value.ttlSeconds <= 0 ||
    value.ttlSeconds > MAX_TTL_SECONDS
  ) {
    throw new Error(
      `cache for ${pattern} must declare a positive finite ttlSeconds of at most 30 days`,
    );
  }
  let tags: string[] = [];
  if (value.tags !== undefined) {
    if (!Array.isArray(value.tags)) {
      throw new TypeError(
        `cache for ${pattern} must declare tags as an array of defineCacheTag() declarations`,
      );
    }
    tags = declaredCacheTagTemplates(pattern, value.tags);
    validateTagTemplates(pattern, tags);
  }
  return {
    tags,
    ttlMs: Math.round(value.ttlSeconds * 1000),
    varyHeaders: validateVaryHeaders(pattern, value.varyHeaders),
    varyQuery: validateVaryQuery(pattern, value.varyQuery),
  };
}
