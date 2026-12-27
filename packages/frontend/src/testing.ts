import {
  isCacheTaggedResult,
  isNotFoundResult,
  isRedirectResult,
  type CacheTaggedResult,
  type LoadContext,
  type NotFoundResult,
  type RedirectResult,
} from "./routing/load.ts";
import { DEFAULT_CSRF_COOKIE_NAME } from "./client/csrf-cookie.ts";

export {
  isCacheTaggedResult,
  isNotFoundResult,
  isRedirectResult,
  resolveLoadOutcome,
  type LoadOutcome,
} from "./routing/load.ts";

export interface LoadContextOptions<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  params?: Params;
  request?: Request;
  locale?: Locale;
  pathname?: string;
  searchParams?: URLSearchParams;
}

export function loadContext<
  Ctx,
  Locale extends string,
  Params extends Record<string, string | string[]> = Record<string, string>,
>(
  ctx: Ctx,
  options: LoadContextOptions<Locale, Params> & { locale: Locale },
): LoadContext<Ctx, Locale, Params>;
export function loadContext<
  Ctx,
  Params extends Record<string, string | string[]> = Record<string, string>,
>(ctx: Ctx, options?: LoadContextOptions<string, Params>): LoadContext<Ctx, string, Params>;
export function loadContext<Ctx>(
  ctx: Ctx,
  options: LoadContextOptions<string, Record<string, string | string[]>> = {},
): LoadContext<Ctx, string, Record<string, string | string[]>> {
  const request = options.request ?? new Request("http://localhost/"),
    url = new URL(request.url);
  return {
    ctx,
    locale: options.locale ?? "en",
    params: options.params ?? {},
    pathname: options.pathname ?? url.pathname,
    request,
    searchParams: options.searchParams ?? url.searchParams,
  };
}

export function loadProps<T extends object>(
  result: T | RedirectResult | NotFoundResult | CacheTaggedResult<T>,
): T {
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

export type TestFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface CsrfMirrorOptions {
  csrfCookieName?: string;
}

export function mirrorCsrfCookie(fetchFn: TestFetch, options?: CsrfMirrorOptions): TestFetch {
  const cookieName = options?.csrfCookieName ?? DEFAULT_CSRF_COOKIE_NAME,
    prefix = `${cookieName}=`,
    keepSecure = cookieName.startsWith("__Host-") || cookieName.startsWith("__Secure-");
  return async (url: string, init?: RequestInit): Promise<Response> => {
    const response = await fetchFn(url, init);
    if (typeof document !== "undefined") {
      const listed = response.headers.getSetCookie(),
        combined = response.headers.get("set-cookie"),
        setCookies =
          listed.length > 0 || combined === null
            ? listed
            : combined.split(/, (?=[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/u);
      for (const setCookie of setCookies) {
        const semi = setCookie.indexOf(";"),
          pair = semi === -1 ? setCookie : setCookie.slice(0, semi);
        if (pair.startsWith(prefix)) {
          document.cookie = keepSecure ? setCookie : setCookie.replace(/;\s*secure(?=;|$)/iu, "");
        }
      }
    }
    return response;
  };
}

export {
  createJobsHarness,
  type JobsHarness,
  type JobsHarnessOptions,
} from "@kamski-js/core/internal";
