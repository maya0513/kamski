import {
  isNotFoundResult,
  isRedirectResult,
  type NotFoundResult,
  type RedirectResult,
} from "./routing/load.ts";

export { isNotFoundResult, isRedirectResult, resolveLoadOutcome } from "./routing/load.ts";
export type { LoadOutcome } from "./routing/load.ts";

export function loadProps<T extends Record<string, unknown>>(
  result: T | RedirectResult | NotFoundResult,
): T {
  if (isRedirectResult(result)) {
    throw new TypeError(`load returned a redirect to ${result.url} instead of props`);
  }
  if (isNotFoundResult(result)) {
    throw new TypeError("load returned notFound() instead of props");
  }
  return result;
}

export type TestFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface CsrfMirrorOptions {
  csrfCookieName?: string;
}

const DEFAULT_CSRF_COOKIE_NAME = "kamski_csrf";

export function mirrorCsrfCookie(fetchFn: TestFetch, options?: CsrfMirrorOptions): TestFetch {
  const cookieName = options?.csrfCookieName ?? DEFAULT_CSRF_COOKIE_NAME,
    prefix = `${cookieName}=`;
  return async (url: string, init?: RequestInit): Promise<Response> => {
    const response = await fetchFn(url, init);
    if (typeof document !== "undefined") {
      for (const setCookie of response.headers.getSetCookie()) {
        const semi = setCookie.indexOf(";"),
          pair = semi === -1 ? setCookie : setCookie.slice(0, semi);
        if (pair.startsWith(prefix)) {
          document.cookie = setCookie;
        }
      }
    }
    return response;
  };
}
