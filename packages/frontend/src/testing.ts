import { DEFAULT_CSRF_COOKIE } from "./client/csrf-cookie.ts";
import {
  isCacheTaggedResult,
  isNotFoundResult,
  isRedirectResult,
  type LoadContext,
} from "./routing/load.ts";
export { isNotFoundResult, isRedirectResult, resolveLoadOutcome } from "./routing/load.ts";
export { createJobsHarness, type JobsHarness, type JobsHarnessOptions } from "@kamski-js/core";

export function loadProps<Props>(result: Props): Props;
export function loadProps(result: unknown): unknown {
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

export function loadContext<Ctx>(
  ctx: Ctx,
  overrides: Partial<Omit<LoadContext<Ctx>, "ctx">> = {},
): LoadContext<Ctx> {
  const request = overrides.request ?? new Request("http://localhost/"),
    url = new URL(request.url);
  return {
    ctx,
    locale: overrides.locale ?? "en",
    params: overrides.params ?? {},
    pathname: overrides.pathname ?? url.pathname,
    request,
    searchParams: overrides.searchParams ?? url.searchParams,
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
