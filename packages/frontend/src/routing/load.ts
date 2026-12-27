export type ReadonlyCtx<Ctx> = unknown extends Ctx ? Ctx : Readonly<Ctx>;

export interface LoadContext<
  Ctx = unknown,
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  params: Params;
  request: Request;
  ctx: ReadonlyCtx<Ctx>;
  locale: Locale;
  pathname: string;
  searchParams: URLSearchParams;
}

const LOAD_RESULT_BRAND: unique symbol = Symbol("kamski.loadResult");

export interface RedirectResult {
  readonly [key: string]: unknown;
  readonly [LOAD_RESULT_BRAND]: true;
  readonly kamskiLoadResult: "redirect";
  readonly url: string;
  readonly status: number;
}

export interface NotFoundResult {
  readonly [key: string]: unknown;
  readonly [LOAD_RESULT_BRAND]: true;
  readonly kamskiLoadResult: "notfound";
}

export interface CacheTaggedResult<P extends object = object> {
  readonly [LOAD_RESULT_BRAND]: true;
  readonly kamskiLoadResult: "cache-tags";
  readonly props: P;
  readonly tags: readonly string[];
}

export type LoadResult = object | RedirectResult | NotFoundResult | CacheTaggedResult;

export type LoadFunction<
  Ctx = unknown,
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> = (context: LoadContext<Ctx, Locale, Params>) => Promise<LoadResult> | LoadResult;

export type LoadProps<F extends LoadFunction<never, never, never>> =
  Exclude<Awaited<ReturnType<F>>, RedirectResult | NotFoundResult> extends infer R
    ? R extends CacheTaggedResult<infer P>
      ? P
      : R
    : never;

export interface ClientLoadContext<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  params: Params;
  locale: Locale;
  pathname: string;
  searchParams: URLSearchParams;
  signal: AbortSignal;
}

export type ClientLoadResult = object | RedirectResult | NotFoundResult;

export type ClientLoadFunction<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> = (context: ClientLoadContext<Locale, Params>) => Promise<ClientLoadResult> | ClientLoadResult;

export type ClientLoadProps<F extends ClientLoadFunction<never, never>> = Exclude<
  Awaited<ReturnType<F>>,
  RedirectResult | NotFoundResult
>;

export interface PageCacheDeclaration {
  ttlSeconds: number;
  tags?: string[];
  varyQuery?: string[];
  varyHeaders?: string[];
}

export interface NormalizedPageCache {
  ttlMs: number;
  tags: string[];
  varyQuery: string[];
  varyHeaders: string[];
}

function normalizeVaryNames(
  pattern: string,
  field: "varyQuery" | "varyHeaders",
  value: string[] | undefined,
): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new TypeError(`cache for ${pattern} must declare ${field} as an array of strings`);
  }
  if (value.length > 32) {
    throw new Error(`cache for ${pattern} must declare at most 32 ${field} entries`);
  }
  const names: string[] = [];
  for (const name of value) {
    if (typeof name !== "string") {
      throw new TypeError(`cache for ${pattern} must use non-empty string ${field} names`);
    }
    if (name.length === 0) {
      throw new Error(`cache for ${pattern} must use non-empty string ${field} names`);
    }
    if (name.length > 128) {
      throw new Error(`cache for ${pattern} must use ${field} names of at most 128 characters`);
    }
    const normalized = field === "varyHeaders" ? name.toLowerCase() : name;
    if (field === "varyHeaders" && (normalized === "cookie" || normalized === "authorization")) {
      throw new Error(
        `cache for ${pattern} must not vary on ${normalized}; credentialed requests never use the page cache`,
      );
    }
    if (!names.includes(normalized)) {
      names.push(normalized);
    }
  }
  return names;
}

export function normalizePageCache(
  pattern: string,
  declaration: PageCacheDeclaration,
): NormalizedPageCache {
  if (typeof declaration.ttlSeconds !== "number") {
    throw new TypeError(
      `cache for ${pattern} must declare a positive finite ttlSeconds of at most 30 days`,
    );
  }
  if (
    !Number.isFinite(declaration.ttlSeconds) ||
    declaration.ttlSeconds <= 0 ||
    declaration.ttlSeconds > 30 * 24 * 3600
  ) {
    throw new Error(
      `cache for ${pattern} must declare a positive finite ttlSeconds of at most 30 days`,
    );
  }
  const tags = normalizeCacheTags(pattern, declaration.tags ?? []);
  assertCacheTagTemplates(pattern, tags);
  return {
    tags,
    ttlMs: declaration.ttlSeconds * 1000,
    varyHeaders: normalizeVaryNames(pattern, "varyHeaders", declaration.varyHeaders),
    varyQuery: normalizeVaryNames(pattern, "varyQuery", declaration.varyQuery),
  };
}

function normalizeCacheTags(pattern: string, tags: readonly unknown[]): string[] {
  if (!Array.isArray(tags)) {
    throw new TypeError(`cache for ${pattern} must declare tags as an array of strings`);
  }
  if (tags.length > 32) {
    throw new Error(`cache for ${pattern} must declare at most 32 tags`);
  }
  const checked: string[] = [];
  for (const tag of tags) {
    if (typeof tag !== "string") {
      throw new TypeError(
        `cache for ${pattern} must use non-empty string tags of at most 128 characters`,
      );
    }
    if (tag.length === 0 || tag.length > 128) {
      throw new Error(
        `cache for ${pattern} must use non-empty string tags of at most 128 characters`,
      );
    }
    checked.push(tag);
  }
  return [...new Set(checked)];
}

function patternParamNames(pattern: string): Set<string> {
  const names = new Set<string>();
  for (const segment of pattern.split("/")) {
    const match = /^\[(?:\.\.\.)?(?<name>[A-Za-z_][A-Za-z0-9_]*)\]$/u.exec(segment);
    if (match?.groups?.name !== undefined) {
      names.add(match.groups.name);
    }
  }
  return names;
}

function assertCacheTagTemplates(pattern: string, tags: readonly string[]): void {
  const params = patternParamNames(pattern);
  for (const tag of tags) {
    let rest = tag;
    while (rest.includes("{") || rest.includes("}")) {
      const match = /\{(?<name>[A-Za-z_][A-Za-z0-9_]*)\}/u.exec(rest);
      if (match === null || rest.slice(0, match.index).includes("}")) {
        throw new Error(`cache for ${pattern} must write tag placeholders as {param}: ${tag}`);
      }
      if (!params.has(String(match.groups?.name))) {
        throw new Error(
          `cache for ${pattern} must name route params in tag placeholders: ${tag} names {${match.groups?.name}}`,
        );
      }
      rest = rest.slice(match.index + match[0].length);
    }
  }
}

export function expandCacheTags(
  pattern: string,
  tags: readonly string[],
  params: Record<string, string | string[]>,
): string[] {
  const expanded = tags.map((tag) =>
    tag.replaceAll(/\{(?<name>[A-Za-z_][A-Za-z0-9_]*)\}/gu, (_placeholder, name: string) => {
      const value = params[name];
      if (value === undefined) {
        throw new Error(
          `cache for ${pattern} tag ${tag} needs param ${name} and the route supplied none`,
        );
      }
      return Array.isArray(value) ? value.join("/") : value;
    }),
  );
  for (const tag of expanded) {
    if (tag.length > 128) {
      throw new Error(`cache for ${pattern} must expand tags to at most 128 characters`);
    }
  }
  return [...new Set(expanded)];
}

export function withCacheTags<P extends object>(
  props: P,
  tags: readonly string[],
): CacheTaggedResult<P> {
  return { [LOAD_RESULT_BRAND]: true, kamskiLoadResult: "cache-tags", props, tags: [...tags] };
}

function hasUrlControl(url: string): boolean {
  for (const ch of url) {
    const code = Number(ch.codePointAt(0));
    if (code <= 32 || code === 127) {
      return true;
    }
  }
  return false;
}

export function redirect(url: string, status = 302): RedirectResult {
  if (typeof url !== "string") {
    throw new TypeError("redirect url must be non-empty without controls, spaces, or backslashes");
  }
  if (url.length === 0 || url.includes("\\") || hasUrlControl(url)) {
    throw new Error("redirect url must be non-empty without controls, spaces, or backslashes");
  }
  if (typeof status !== "number") {
    throw new TypeError(`redirect status must be 301, 302, 303, 307, or 308: ${String(status)}`);
  }
  if (![301, 302, 303, 307, 308].includes(status)) {
    throw new Error(`redirect status must be 301, 302, 303, 307, or 308: ${status}`);
  }
  return { [LOAD_RESULT_BRAND]: true, kamskiLoadResult: "redirect", status, url };
}

export function notFound(): NotFoundResult {
  return { [LOAD_RESULT_BRAND]: true, kamskiLoadResult: "notfound" };
}

function hasLoadBrand(value: unknown, kind: string): boolean {
  return (
    isPropsObject(value) &&
    (value as Record<PropertyKey, unknown>)[LOAD_RESULT_BRAND] === true &&
    value.kamskiLoadResult === kind
  );
}

export function isRedirectResult(value: unknown): value is RedirectResult {
  return hasLoadBrand(value, "redirect");
}

export function isNotFoundResult(value: unknown): value is NotFoundResult {
  return hasLoadBrand(value, "notfound");
}

export function isPropsObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type LoadOutcome =
  | { kind: "props"; props: Record<string, unknown>; cacheTags: string[] }
  | { kind: "redirect"; url: string; status: number }
  | { kind: "notfound" };

export function isCacheTaggedResult(value: unknown): value is CacheTaggedResult {
  return hasLoadBrand(value, "cache-tags");
}

function assertPropsObject(pattern: string, value: unknown): Record<string, unknown> {
  if (!isPropsObject(value)) {
    throw new TypeError(
      `load for ${pattern} must return a props object, redirect(), notFound(), or withCacheTags()`,
    );
  }
  if ("params" in value || "request" in value || "kamskiLoadResult" in value) {
    throw new Error(
      `load for ${pattern} must not return the reserved keys "params", "request", or "kamskiLoadResult" in props`,
    );
  }
  return value;
}

export function resolveLoadOutcome(pattern: string, value: unknown): LoadOutcome {
  if (isRedirectResult(value)) {
    return { kind: "redirect", status: value.status, url: value.url };
  }
  if (isNotFoundResult(value)) {
    return { kind: "notfound" };
  }
  if (isCacheTaggedResult(value)) {
    return {
      cacheTags: normalizeCacheTags(pattern, value.tags),
      kind: "props",
      props: assertPropsObject(pattern, value.props),
    };
  }
  return { cacheTags: [], kind: "props", props: assertPropsObject(pattern, value) };
}

export type ClientLoadOutcome =
  | { kind: "props"; props: Record<string, unknown> }
  | { kind: "redirect"; url: string }
  | { kind: "notfound" };

export function resolveClientLoadOutcome(pattern: string, value: unknown): ClientLoadOutcome {
  if (isRedirectResult(value)) {
    return { kind: "redirect", url: value.url };
  }
  if (isNotFoundResult(value)) {
    return { kind: "notfound" };
  }
  if (isCacheTaggedResult(value)) {
    throw new Error(
      `load for ${pattern} returned withCacheTags(): cache tags apply to server-rendered pages, and this page renders in the browser`,
    );
  }
  return { kind: "props", props: assertPropsObject(pattern, value) };
}
