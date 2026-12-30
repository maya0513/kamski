import { requestCtx, type RequestCtx } from "@kamski-js/core/internal";
import { DEFAULT_CSRF_COOKIE } from "./client/csrf-cookie.ts";
import {
  isCacheTaggedResult,
  isNotFoundResult,
  isRedirectResult,
  type CacheTaggedResult,
  type LoadContext,
  type NotFoundResult,
  type RedirectResult,
} from "./routing/load.ts";
export {
  isCacheTaggedResult,
  isNotFoundResult,
  isRedirectResult,
  resolveLoadOutcome,
  type LoadOutcome,
} from "./routing/load.ts";
export { createJobsHarness, type JobsHarness, type JobsHarnessOptions } from "@kamski-js/core";

export function loadProps<Props extends object>(
  result: Props | RedirectResult | NotFoundResult | CacheTaggedResult<Props>,
): Props {
  if (isRedirectResult(result)) {
    throw new TypeError(
      "load returned a redirect instead of props: assert the redirect result directly, or call loadProps on a props result",
    );
  }
  if (isNotFoundResult(result)) {
    throw new TypeError("load returned notFound() instead of props");
  }
  return isCacheTaggedResult(result) ? result.props : result;
}

export interface LoadContextOptions<
  Locale extends string = string,
  Params = Record<never, never>,
  SearchParams = Record<never, never>,
> {
  locale?: Locale | undefined;
  params?: Params | undefined;
  pathname?: string | undefined;
  request?: Request | undefined;
  searchParams?: SearchParams | undefined;
}

export function loadContext<
  Ctx,
  Locale extends string,
  Params = Record<never, never>,
  SearchParams = Record<never, never>,
>(
  ctx: Ctx,
  options: LoadContextOptions<Locale, Params, SearchParams> & { locale: Locale },
): LoadContext<RequestCtx<Ctx>, Locale, Params, SearchParams>;
export function loadContext<
  Ctx,
  Params = Record<never, never>,
  SearchParams = Record<never, never>,
>(
  ctx: Ctx,
  options?: LoadContextOptions<string, Params, SearchParams>,
): LoadContext<RequestCtx<Ctx>, string, Params, SearchParams>;
export function loadContext<Ctx>(
  ctx: Ctx,
  overrides: LoadContextOptions<string, Record<string, unknown>, Record<string, unknown>> = {},
): LoadContext<RequestCtx<Ctx>, string, Record<string, unknown>, Record<string, unknown>> {
  const request = overrides.request ?? new Request("http://localhost/"),
    url = new URL(request.url);
  return {
    ctx: requestCtx(ctx, request, { transport: "page" }),
    locale: overrides.locale ?? "en",
    params: overrides.params ?? {},
    pathname: overrides.pathname ?? url.pathname,
    request,
    searchParams: overrides.searchParams ?? {},
  };
}

export type TestFetch = (url: string, init?: RequestInit) => Promise<Response>;

export function mirrorCsrfCookie(
  fetchImpl: TestFetch,
  options: { csrfCookieName?: string | undefined } = {},
): TestFetch {
  const cookieName = options.csrfCookieName ?? DEFAULT_CSRF_COOKIE;
  return async (url, init) => {
    const response = await fetchImpl(url, init);
    if (typeof document === "undefined") {
      return response;
    }
    let cookies = response.headers.getSetCookie();
    if (cookies.length === 0) {
      const combined = response.headers.get("set-cookie");
      cookies = combined === null ? [] : combined.split(/, (?=[^;,=]+=)/u);
    }
    for (const cookie of cookies) {
      const semi = cookie.indexOf(";"),
        pair = cookie.slice(0, semi === -1 ? undefined : semi).trim();
      if (pair.startsWith(`${cookieName}=`)) {
        const secure =
          cookieName.startsWith("__Host-") || cookieName.startsWith("__Secure-") ? "; Secure" : "";
        document.cookie = `${pair}; Path=/${secure}`;
      }
    }
    return response;
  };
}
export {
  createTestApp,
  type TestApp,
  type TestAppDeclaration,
  type TestAppOptions,
  type TestEntry,
  type TestInstanceOptions,
  type TestInstanceState,
} from "./testing-app.ts";
