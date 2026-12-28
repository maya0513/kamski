import { setClientIp, type DispatchHooks } from "@kamski-js/core";
import type { Endpoint } from "./endpoints/endpoint.ts";
import { createDispatcher } from "./endpoints/dispatch.ts";
import { routeEntries } from "./routing/route-table.ts";

export {
  createJobsHarness,
  type JobsHarness,
  type JobsHarnessOptions,
} from "@kamski-js/core/internal";

export interface TestClientOptions<Ctx> {
  baseUrl?: string;
  clientIp?: string;
  ctx: Ctx;
  hooks?: DispatchHooks<Ctx>;
  maxBodyBytes?: number;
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
  setCookie(setCookie: string): void;
}

export function createTestClient<Ctx>(
  endpoints: readonly Endpoint<Ctx>[],
  options: TestClientOptions<Ctx>,
): TestClient {
  const dispatch = createDispatcher(routeEntries(endpoints), options.ctx, {
    hooks: options.hooks,
    maxBodyBytes: options.maxBodyBytes,
  });
  const baseUrl = options.baseUrl ?? "http://localhost";
  const jar = new Map<string, string>();

  const applySetCookie = (setCookie: string): void => {
    const parts = setCookie.split(";");
    const pair = (parts[0] as string).trim();
    const equals = pair.indexOf("=");
    if (equals === -1) {
      jar.delete(pair);
      return;
    }
    const name = pair.slice(0, equals).trim();
    const value = pair.slice(equals + 1).trim();
    const attributes = parts.slice(1).map((part) => part.trim().toLowerCase());
    const expired = attributes.some(
      (attribute) =>
        attribute === "max-age=0" ||
        (attribute.startsWith("expires=") &&
          Date.parse(attribute.slice("expires=".length)) <= Date.now()),
    );
    if (value === "" || expired) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  };

  const cookieHeader = (): string =>
    [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");

  const send = async (
    request: Request,
    clientIp: string | undefined,
    useJar: boolean,
  ): Promise<Response> => {
    const ip = clientIp ?? options.clientIp;
    if (ip !== undefined) {
      setClientIp(request, ip);
    }
    const response = await dispatch(request);
    if (useJar) {
      for (const setCookie of response.headers.getSetCookie()) {
        applySetCookie(setCookie);
      }
    }
    return response;
  };

  const withJar = (headers: Headers): Headers => {
    if (!headers.has("cookie") && jar.size > 0) {
      headers.set("cookie", cookieHeader());
    }
    return headers;
  };

  return {
    clearCookies(): void {
      jar.clear();
    },
    cookieHeader,
    cookieValue(name: string): string | undefined {
      return jar.get(name);
    },
    async dispatch(request: Request): Promise<Response> {
      return send(request, undefined, false);
    },
    async fetch(url: string, init: RequestInit = {}): Promise<Response> {
      const headers = withJar(new Headers(init.headers));
      const request = new Request(new URL(url, baseUrl), { ...init, headers });
      return send(request, undefined, true);
    },
    async request(
      method: string,
      path: string,
      requestOptions: TestRequestOptions = {},
    ): Promise<Response> {
      const headers = withJar(new Headers(requestOptions.headers));
      if (requestOptions.cookie !== undefined) {
        headers.set("cookie", requestOptions.cookie);
      }
      if (requestOptions.csrf !== undefined) {
        headers.set("x-csrf-token", requestOptions.csrf);
      }
      if (requestOptions.idempotencyKey !== undefined) {
        headers.set("idempotency-key", requestOptions.idempotencyKey);
      }
      let body: BodyInit | undefined;
      if (requestOptions.formData !== undefined) {
        body = requestOptions.formData;
      } else if (requestOptions.body !== undefined) {
        body = JSON.stringify(requestOptions.body);
        if (!headers.has("content-type")) {
          headers.set("content-type", "application/json");
        }
      }
      const request = new Request(new URL(path, baseUrl), {
        ...(body === undefined ? {} : { body }),
        headers,
        method,
      });
      return send(request, requestOptions.clientIp, true);
    },
    setCookie(setCookie: string): void {
      applySetCookie(setCookie);
    },
  };
}
