export type ReadonlyCtx<Ctx> = unknown extends Ctx ? Ctx : Readonly<Ctx>;

export interface LoadContext<Ctx = unknown, Locale extends string = string> {
  params: Record<string, string>;
  request: Request;
  ctx: ReadonlyCtx<Ctx>;
  locale: Locale;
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

export type LoadResult = Record<string, unknown> | RedirectResult | NotFoundResult;

export type LoadFunction<Ctx = unknown, Locale extends string = string> = (
  context: LoadContext<Ctx, Locale>,
) => Promise<LoadResult> | LoadResult;

export type LoadProps<F extends LoadFunction<never, never>> = Exclude<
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
    throw new TypeError(`cache for ${pattern} must declare at most 32 ${field} entries`);
  }
  const names: string[] = [];
  for (const name of value) {
    if (typeof name !== "string" || name.length === 0) {
      throw new TypeError(`cache for ${pattern} must use non-empty string ${field} names`);
    }
    if (name.length > 128) {
      throw new TypeError(`cache for ${pattern} must use ${field} names of at most 128 characters`);
    }
    const normalized = field === "varyHeaders" ? name.toLowerCase() : name;
    if (field === "varyHeaders" && (normalized === "cookie" || normalized === "authorization")) {
      throw new TypeError(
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
  if (
    typeof declaration.ttlSeconds !== "number" ||
    !Number.isFinite(declaration.ttlSeconds) ||
    declaration.ttlSeconds <= 0 ||
    declaration.ttlSeconds > 30 * 24 * 3600
  ) {
    throw new TypeError(
      `cache for ${pattern} must declare a positive finite ttlSeconds of at most 30 days`,
    );
  }
  const tags = declaration.tags ?? [];
  if (!Array.isArray(tags)) {
    throw new TypeError(`cache for ${pattern} must declare tags as an array of strings`);
  }
  if (tags.length > 32) {
    throw new TypeError(`cache for ${pattern} must declare at most 32 tags`);
  }
  for (const tag of tags) {
    if (typeof tag !== "string" || tag.length === 0 || tag.length > 128) {
      throw new TypeError(
        `cache for ${pattern} must use non-empty string tags of at most 128 characters`,
      );
    }
  }
  return {
    tags: [...new Set(tags)],
    ttlMs: declaration.ttlSeconds * 1000,
    varyHeaders: normalizeVaryNames(pattern, "varyHeaders", declaration.varyHeaders),
    varyQuery: normalizeVaryNames(pattern, "varyQuery", declaration.varyQuery),
  };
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
  if (url.length === 0 || url.includes("\\") || hasUrlControl(url)) {
    throw new TypeError("redirect url must be non-empty without controls, spaces, or backslashes");
  }
  if (![301, 302, 303, 307, 308].includes(status)) {
    throw new TypeError(`redirect status must be 301, 302, 303, 307, or 308: ${status}`);
  }
  return { [LOAD_RESULT_BRAND]: true, kamskiLoadResult: "redirect", status, url };
}

export function notFound(): NotFoundResult {
  return { [LOAD_RESULT_BRAND]: true, kamskiLoadResult: "notfound" };
}

export interface PageSession<T> {
  id: string;
  data: T;
}

export interface SessionReader<T> {
  readSession(request: Request): Promise<PageSession<T> | null>;
}

export type SessionGuardResult<T> =
  | { ok: true; session: PageSession<T> }
  | { ok: false; redirect: RedirectResult };

export async function requireSession<T>(
  reader: SessionReader<T>,
  request: Request,
  redirectTo: string,
): Promise<SessionGuardResult<T>> {
  const session = await reader.readSession(request);
  if (session === null) {
    return { ok: false, redirect: redirect(redirectTo) };
  }
  return { ok: true, session };
}

export function isRedirectResult(value: unknown): value is RedirectResult {
  return (
    isPropsObject(value) &&
    (value as Record<PropertyKey, unknown>)[LOAD_RESULT_BRAND] === true &&
    value.kamskiLoadResult === "redirect"
  );
}

export function isNotFoundResult(value: unknown): value is NotFoundResult {
  return (
    isPropsObject(value) &&
    (value as Record<PropertyKey, unknown>)[LOAD_RESULT_BRAND] === true &&
    value.kamskiLoadResult === "notfound"
  );
}

export function isPropsObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type LoadOutcome =
  | { kind: "props"; props: Record<string, unknown> }
  | { kind: "redirect"; url: string; status: number }
  | { kind: "notfound" };

export function resolveLoadOutcome(pattern: string, value: unknown): LoadOutcome {
  if (isRedirectResult(value)) {
    return { kind: "redirect", status: value.status, url: value.url };
  }
  if (isNotFoundResult(value)) {
    return { kind: "notfound" };
  }
  if (!isPropsObject(value)) {
    throw new TypeError(
      `load for ${pattern} must return a props object, redirect(), or notFound()`,
    );
  }
  if ("params" in value || "request" in value || "kamskiLoadResult" in value) {
    throw new Error(
      `load for ${pattern} must not return the reserved keys "params", "request", or "kamskiLoadResult" in props`,
    );
  }
  return { kind: "props", props: value };
}
