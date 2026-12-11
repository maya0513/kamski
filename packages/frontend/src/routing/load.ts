export type ReadonlyCtx<Ctx> = unknown extends Ctx ? Ctx : Readonly<Ctx>;

export interface LoadContext<Ctx = unknown> {
  params: Record<string, string>;
  request: Request;
  ctx: ReadonlyCtx<Ctx>;
}

export interface RedirectResult {
  readonly kamskiLoadResult: "redirect";
  readonly url: string;
  readonly status: number;
}

export interface NotFoundResult {
  readonly kamskiLoadResult: "notfound";
}

export type LoadResult = Record<string, unknown> | RedirectResult | NotFoundResult;

export type LoadFunction<Ctx = unknown> = (
  context: LoadContext<Ctx>,
) => Promise<LoadResult> | LoadResult;

export type LoadProps<F extends LoadFunction<never>> = Exclude<
  Awaited<ReturnType<F>>,
  RedirectResult | NotFoundResult
>;

export interface PageCacheDeclaration {
  ttlSeconds: number;
  tags?: string[];
}

export interface NormalizedPageCache {
  ttlMs: number;
  tags: string[];
}

export function normalizePageCache(
  pattern: string,
  declaration: PageCacheDeclaration,
): NormalizedPageCache {
  if (
    typeof declaration.ttlSeconds !== "number" ||
    !Number.isFinite(declaration.ttlSeconds) ||
    declaration.ttlSeconds <= 0
  ) {
    throw new TypeError(`cache for ${pattern} must declare a positive finite ttlSeconds`);
  }
  const tags = declaration.tags ?? [];
  if (!Array.isArray(tags)) {
    throw new TypeError(`cache for ${pattern} must declare tags as an array of strings`);
  }
  for (const tag of tags) {
    if (typeof tag !== "string" || tag.length === 0) {
      throw new TypeError(`cache for ${pattern} must use non-empty string tags`);
    }
  }
  return { tags: [...tags], ttlMs: declaration.ttlSeconds * 1000 };
}

export function redirect(url: string, status = 302): RedirectResult {
  if (url.length === 0) {
    throw new TypeError("redirect url must not be empty");
  }
  if (!Number.isInteger(status) || status < 300 || status > 399) {
    throw new TypeError(`redirect status must be a 3xx integer: ${status}`);
  }
  return { kamskiLoadResult: "redirect", status, url };
}

export function notFound(): NotFoundResult {
  return { kamskiLoadResult: "notfound" };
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
  return isPropsObject(value) && value.kamskiLoadResult === "redirect";
}

export function isNotFoundResult(value: unknown): value is NotFoundResult {
  return isPropsObject(value) && value.kamskiLoadResult === "notfound";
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
