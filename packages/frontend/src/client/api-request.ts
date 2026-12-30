import { isRecord } from "../config-helpers.ts";
import { apiResponse } from "./api-response.ts";
import type { ApiRouteData } from "./api-routes.ts";
import { buildUrl, type ApiCallInputData } from "./api-url.ts";
import { readCsrfToken } from "./csrf-cookie.ts";
import { invalidatePrefetches, notePrefetchResponse } from "./prefetch.ts";
import type { ApiClientOptions } from "./api-client.ts";

export function crossOrigin(baseUrl: string | undefined): boolean {
  if (baseUrl === undefined || !/^https?:\/\//u.test(baseUrl)) {
    return false;
  }
  if (typeof document === "undefined" || typeof location === "undefined") {
    return true;
  }
  return new URL(baseUrl).origin !== location.origin;
}

function multipartBody(body: unknown): FormData {
  if (!isRecord(body)) {
    throw new TypeError("a multipart request body must be an object of fields");
  }
  const data = new FormData();
  const append = (name: string, value: unknown): void => {
    if (value === undefined) {
      return;
    }
    if (value instanceof Blob) {
      data.append(name, value);
      return;
    }
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      typeof value === "bigint"
    ) {
      data.append(name, String(value));
      return;
    }
    throw new TypeError(`body field "${name}" must be a string, number, boolean, bigint, or file`);
  };
  for (const [name, value] of Object.entries(body)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        append(name, item);
      }
    } else {
      append(name, value);
    }
  }
  return data;
}

export function routeMap(routes: readonly ApiRouteData[]): Map<string, ApiRouteData> {
  const byKey = new Map<string, ApiRouteData>();
  for (const route of routes) {
    if (byKey.has(route.key)) {
      throw new Error(`duplicate endpoint key "${route.key}": endpoint keys are unique`);
    }
    byKey.set(route.key, route);
  }
  return byKey;
}

function assertRequestable(key: string, route: ApiRouteData): void {
  if (route.webhook === true) {
    throw new Error(
      `endpoint ${key} is a signed webhook endpoint: declare a separate endpoint for browser use`,
    );
  }
  if (route.sse === true) {
    throw new Error(
      `endpoint ${key} is a server-sent events endpoint: use subscribe() instead of request()`,
    );
  }
  if (route.socket === true) {
    throw new Error(`endpoint ${key} is a socket endpoint: use socket() instead of request()`);
  }
  if (route.transport !== undefined && !route.transport.includes("fetch")) {
    throw new Error(
      `endpoint ${key} does not accept the fetch transport: submit it as a native form instead of request()`,
    );
  }
}

function baseHeaders(
  options: ApiClientOptions,
  input: ApiCallInputData | undefined,
): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    headers[name.toLowerCase()] = value;
  }
  for (const [name, value] of Object.entries(input?.headers ?? {})) {
    if (value !== undefined) {
      headers[name.toLowerCase()] = String(value);
    }
  }
  return headers;
}

function applyCsrfHeader(
  headers: Record<string, string>,
  options: ApiClientOptions,
  isCrossOrigin: boolean,
): void {
  if (!isCrossOrigin && headers["x-csrf-token"] === undefined) {
    const token = options.csrfToken?.() ?? readCsrfToken(options.csrfCookieName);
    if (token !== null && token !== "") {
      headers["x-csrf-token"] = token;
    }
  }
}

function generatedIdempotencyKey(): string {
  const cryptoObject = globalThis.crypto as Crypto | undefined;
  if (cryptoObject === undefined || typeof cryptoObject.randomUUID !== "function") {
    throw new Error(
      "crypto.randomUUID needs a secure context to generate an idempotency key: pass idempotencyKey explicitly",
    );
  }
  return cryptoObject.randomUUID();
}

function applyIdempotencyHeader(args: {
  headers: Record<string, string>;
  input: ApiCallInputData | undefined;
  key: string;
  route: ApiRouteData;
}): void {
  const { headers, input, key, route } = args;
  if (input?.idempotencyKey !== undefined && route.idempotency !== true) {
    throw new Error(`endpoint ${key} does not declare idempotency`);
  }
  if (route.idempotency === true && headers["idempotency-key"] === undefined) {
    if (input?.idempotencyKey === undefined) {
      headers["idempotency-key"] = generatedIdempotencyKey();
    } else {
      const keyValue = input.idempotencyKey;
      if (typeof keyValue !== "string" || keyValue === "" || /\s/u.test(keyValue)) {
        throw new TypeError("idempotencyKey must be a non-empty string without whitespace");
      }
      headers["idempotency-key"] = keyValue;
    }
  }
}

function requestBody(
  headers: Record<string, string>,
  route: ApiRouteData,
  input: ApiCallInputData | undefined,
): BodyInit | null {
  if (input?.body === undefined) {
    return null;
  }
  if (route.multipart === true) {
    const body = multipartBody(input.body);
    delete headers["content-type"];
    return body;
  }
  headers["content-type"] ??= "application/json";
  return JSON.stringify(input.body);
}

export interface ClientState {
  byKey: Map<string, ApiRouteData>;
  options: ApiClientOptions;
}

export function routeFor(state: ClientState, key: string): ApiRouteData {
  const route = state.byKey.get(key);
  if (route === undefined) {
    throw new Error(
      `unknown endpoint key "${key}": declared endpoint keys are ${[...state.byKey.keys()].join(", ")}`,
    );
  }
  return route;
}

export async function requestEndpoint(
  state: ClientState,
  key: string,
  input?: ApiCallInputData,
): Promise<{ body: unknown; headers: Record<string, string | undefined> }> {
  const route = routeFor(state, key);
  assertRequestable(key, route);
  const url = buildUrl(state.options.baseUrl, route.path, input),
    headers = baseHeaders(state.options, input),
    isCrossOrigin = crossOrigin(state.options.baseUrl);
  headers["x-kamski-transport"] = "fetch";
  applyCsrfHeader(headers, state.options, isCrossOrigin);
  applyIdempotencyHeader({ headers, input, key, route });
  const body = requestBody(headers, route, input),
    init: RequestInit = {
      ...(body === null ? {} : { body }),
      headers,
      method: route.method,
    };
  if (isCrossOrigin && route.cors !== undefined) {
    init.credentials = route.cors.credentials ? "include" : "omit";
  }
  const fetchImpl =
      state.options.fetch ??
      (async (target: string, requestInit: RequestInit): Promise<Response> => {
        const fetched = await fetch(target, requestInit);
        return fetched;
      }),
    response = await fetchImpl(url, init).catch((error: unknown) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(route.method)) {
        invalidatePrefetches();
      }
      throw error;
    });
  notePrefetchResponse(response.headers);
  if (!["GET", "HEAD", "OPTIONS"].includes(route.method)) {
    invalidatePrefetches();
  }
  return apiResponse(route, response, state.options);
}
