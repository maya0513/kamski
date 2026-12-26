import { createDispatcher, type DispatchOptions, type RouteEntry } from "./endpoints/dispatch.ts";
import type { Endpoint } from "./endpoints/endpoint.ts";
import { routeEntries } from "./routing/route-table.ts";
import { setClientIp } from "@kamski-js/core/internal";

export {
  createJobsHarness,
  type JobsHarness,
  type JobsHarnessOptions,
} from "@kamski-js/core/internal";

export interface TestClientOptions extends DispatchOptions {
  ctx: unknown;
  baseUrl?: string;
  clientIp?: string;
}

export interface TestRequestOptions {
  body?: unknown;
  clientIp?: string;
  cookie?: string;
  csrf?: string;
  formData?: FormData;
  headers?: Record<string, string>;
  idempotencyKey?: string;
}

export interface TestClient {
  clearCookies(): void;
  cookieHeader(): string;
  cookieValue(name: string): string | undefined;
  dispatch(request: Request): Promise<Response>;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  request(method: string, path: string, options?: TestRequestOptions): Promise<Response>;
  setCookie(pair: string): void;
}

const DEFAULT_BASE_URL = "http://localhost";

function storeSetCookie(jar: Map<string, string>, setCookie: string): void {
  const semi = setCookie.indexOf(";"),
    pair = semi === -1 ? setCookie : setCookie.slice(0, semi),
    eq = pair.indexOf("="),
    name = eq === -1 ? pair : pair.slice(0, eq),
    value = eq === -1 ? "" : pair.slice(eq + 1);
  const maxAge = /(?:^|;)\s*max-age=(?<age>-?\d+)\s*(?:;|$)/iu.exec(setCookie)?.groups?.age;
  if (value === "" || (maxAge !== undefined && Number(maxAge) <= 0)) {
    jar.delete(name);
  } else {
    jar.set(name, value);
  }
}

export function createTestClient(
  endpoints: readonly Endpoint[],
  options: TestClientOptions,
): TestClient {
  const routes: RouteEntry[] = routeEntries(endpoints),
    dispatcher = createDispatcher(routes, options.ctx, options),
    baseUrl = options.baseUrl ?? DEFAULT_BASE_URL,
    jar = new Map<string, string>(),
    cookieHeader = (): string =>
      [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; "),
    fetchImpl = async (url: string, init?: RequestInit, clientIp?: string): Promise<Response> => {
      const headers = new Headers(init?.headers),
        explicitCookie = headers.get("cookie"),
        stored = cookieHeader();
      headers.delete("cookie");
      const request = new Request(new URL(url, baseUrl), { ...init, headers }),
        cookie = explicitCookie ?? (stored === "" ? null : stored);
      if (cookie !== null) {
        request.headers.set("cookie", cookie);
      }
      const ip = clientIp ?? options.clientIp;
      if (ip !== undefined) {
        setClientIp(request, ip);
      }
      const response = await dispatcher(request);
      for (const setCookie of response.headers.getSetCookie()) {
        storeSetCookie(jar, setCookie);
      }
      return response;
    };
  return {
    clearCookies: (): void => {
      jar.clear();
    },
    cookieHeader,
    cookieValue: (name: string): string | undefined => jar.get(name),
    dispatch: async (request: Request): Promise<Response> => {
      const response = await dispatcher(request);
      return response;
    },
    fetch: fetchImpl,
    request: async (
      method: string,
      path: string,
      requestOptions: TestRequestOptions = {},
    ): Promise<Response> => {
      const headers = new Headers(requestOptions.headers),
        init: RequestInit = { headers, method };
      if (requestOptions.formData !== undefined) {
        init.body = requestOptions.formData;
      } else if (requestOptions.body !== undefined) {
        headers.set("content-type", "application/json");
        init.body = JSON.stringify(requestOptions.body);
      }
      if (requestOptions.csrf !== undefined) {
        headers.set("x-csrf-token", requestOptions.csrf);
      }
      if (requestOptions.idempotencyKey !== undefined) {
        headers.set("idempotency-key", requestOptions.idempotencyKey);
      }
      if (requestOptions.cookie !== undefined) {
        headers.set("cookie", requestOptions.cookie);
      }
      const response = await fetchImpl(path, init, requestOptions.clientIp);
      return response;
    },
    setCookie: (pair: string): void => {
      storeSetCookie(jar, pair);
    },
  };
}
