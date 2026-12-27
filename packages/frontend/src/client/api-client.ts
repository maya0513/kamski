import { localizeValidationIssues } from "./api-error.ts";
import { readApiResponse } from "./api-response.ts";
import type {
  ApiCallErrors,
  ApiCallInput,
  ApiCallResult,
  ApiClientOptions,
  ApiEventSource,
  ApiEventSourceFactory,
  ApiFetch,
  ApiRequestInput,
  ApiRouteData,
  ApiSocketReceive,
  ApiSocketSend,
  SocketKeyOf,
  SseHandlersOf,
  SseKeyOf,
  SseSubscription,
} from "./api-types.ts";
import { DEFAULT_CSRF_COOKIE_NAME } from "./csrf-cookie.ts";
import { createFormControls, type FormControls, type FormValuesOf } from "./form.ts";
import { subscribeToRoute } from "./api-subscribe.ts";
import {
  assertFormControlsAvailable,
  indexApiRoutes,
  isDeclaredErrorForKey,
} from "./api-routes.ts";
import { buildUrl, parseRouteSegments, scalarText } from "./api-url.ts";
import { connectSocket, type ClientSocket, type SocketHandlers } from "./api-socket.ts";

export {
  createApiError,
  createDeclaredApiError,
  createValidationError,
  isApiError,
  isDeclaredApiError,
  isUnauthorized,
  isValidationError,
  isValidationFailure,
  type ApiError,
  type ApiErrorKind,
  type DeclaredApiError,
  type UnauthorizedErrorBody,
  type ValidationError,
  type ValidationFailureBody,
  type ValidationIssue,
} from "./api-error.ts";
export type { ClientSocket, SocketHandlers } from "./api-socket.ts";
export type {
  ApiBodyField,
  ApiCallEvents,
  ApiCallErrors,
  ApiCallHeaders,
  ApiCallInput,
  ApiCallOutput,
  ApiCallResult,
  ApiDeclaredHeader,
  ApiCallStreamError,
  ApiClientOptions,
  ApiEventSource,
  ApiEventSourceFactory,
  ApiFetch,
  ApiRequestInput,
  ApiRouteData,
  ApiSocketReceive,
  ApiSocketSend,
  SocketKeyOf,
  SseHandlersOf,
  SseListener,
  SseSubscription,
  ValidationMessages,
} from "./api-types.ts";

export interface ApiClient<Map> {
  request<K extends keyof Map & string>(
    key: K,
    input?: ApiCallInput<Map[K]>,
  ): Promise<ApiCallResult<Map[K]>>;
  isDeclaredError<K extends keyof Map & string>(
    key: K,
    error: unknown,
  ): error is ApiCallErrors<Map[K]>;
  form<K extends keyof Map & string>(key: K): FormControls<FormValuesOf<Map[K]>>;
  subscribe<K extends SseKeyOf<Map>>(
    key: K,
    handlers: SseHandlersOf<Map[K]>,
    input?: ApiCallInput<Map[K]>,
  ): SseSubscription;
  socket<K extends SocketKeyOf<Map>>(
    key: K,
    handlers: SocketHandlers<ApiSocketReceive<Map[K]>>,
    input?: ApiCallInput<Map[K]>,
  ): ClientSocket<ApiSocketSend<Map[K]>>;
}

export function readCsrfToken(cookieName: string = DEFAULT_CSRF_COOKIE_NAME): string | null {
  if (typeof document === "undefined") {
    return null;
  }
  const prefix = `${cookieName}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length);
      return value === "" ? null : value;
    }
  }
  return null;
}

export function clearCsrfToken(cookieName: string = DEFAULT_CSRF_COOKIE_NAME): void {
  if (typeof document === "undefined") {
    return;
  }
  const secure = /^__(?:host|secure)-/iu.test(cookieName) ? "; Secure" : "";
  document.cookie = `${cookieName}=; Max-Age=0; Path=/${secure}`;
}

function appendFormValue(data: FormData, name: string, value: unknown): void {
  if (value instanceof Blob) {
    data.append(name, value);
    return;
  }
  data.append(
    name,
    scalarText(value, `body field "${name}"`, "string, number, boolean, bigint, or file"),
  );
}

function appendFormField(data: FormData, name: string, value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item !== undefined) {
        appendFormValue(data, name, item);
      }
    }
    return;
  }
  appendFormValue(data, name, value);
}

const IDEMPOTENCY_KEY_PATTERN = /^[\u0021-\u007E]{1,512}$/u;

function applyIdempotencyKey(args: {
  headers: Record<string, string>;
  key: string;
  route: ApiRouteData;
  supplied: unknown;
}): void {
  const { headers, key, route, supplied } = args;
  if (route.idempotency !== true) {
    if (supplied !== undefined) {
      throw new Error(
        `endpoint ${key} does not declare idempotency: remove idempotencyKey, or declare idempotency on the endpoint so the key has declared retention`,
      );
    }
    return;
  }
  const existingName = Object.keys(headers).find(
    (name) => name.toLowerCase() === "idempotency-key",
  );
  let idempotencyKey: unknown = supplied ?? headers[existingName ?? ""];
  if (idempotencyKey === undefined) {
    if (typeof globalThis.crypto.randomUUID !== "function") {
      throw new TypeError(
        `endpoint ${key} declares idempotency but this environment cannot generate a key: crypto.randomUUID needs a secure context, so supply idempotencyKey per logical operation`,
      );
    }
    idempotencyKey = globalThis.crypto.randomUUID();
  }
  if (typeof idempotencyKey !== "string" || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    throw new TypeError(
      `endpoint ${key} idempotencyKey must be a non-empty string of at most 512 visible ASCII characters: use one key per logical operation and reuse it only to retry that operation`,
    );
  }
  if (existingName !== undefined && existingName !== "idempotency-key") {
    Reflect.deleteProperty(headers, existingName);
  }
  headers["idempotency-key"] = idempotencyKey;
}

function buildFormData(body: unknown): FormData {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new TypeError("a multipart request body must be an object of fields");
  }
  const data = new FormData();
  for (const [name, value] of Object.entries(body)) {
    if (value !== undefined) {
      appendFormField(data, name, value);
    }
  }
  return data;
}

export function createApiClient<Map>(
  routes: readonly ApiRouteData[],
  options?: ApiClientOptions,
): ApiClient<Map> {
  const routeFor = indexApiRoutes(routes, (route) => ({
    route,
    segments: parseRouteSegments(route.path),
  }));
  const doFetch: ApiFetch =
      options?.fetch ??
      (async (url, init): Promise<Response> => {
        const response = await globalThis.fetch(url, init);
        return response;
      }),
    baseUrl = options?.baseUrl ?? "";
  let baseIsSameOrigin: boolean | null = null;
  const openEventSource: ApiEventSourceFactory =
      options?.eventSource ??
      ((url: string, init?: { withCredentials: boolean }): ApiEventSource =>
        new EventSource(url, init)),
    baseSameOrigin = (): boolean => {
      baseIsSameOrigin ??=
        baseUrl === "" ||
        ("location" in globalThis &&
          new URL(baseUrl, globalThis.location.href).origin === globalThis.location.origin);
      return baseIsSameOrigin;
    };
  const client: ApiClient<Map> = {
    form: <K extends keyof Map & string>(key: K): FormControls<FormValuesOf<Map[K]>> => {
      const { route } = routeFor(key);
      assertFormControlsAvailable(route, key);
      return createFormControls<FormValuesOf<Map[K]>>(route.bodyFields);
    },
    isDeclaredError: <K extends keyof Map & string>(
      key: K,
      error: unknown,
    ): error is ApiCallErrors<Map[K]> => {
      routeFor(key);
      return isDeclaredErrorForKey(key, error);
    },
    request: async <K extends keyof Map & string>(
      key: K,
      input?: ApiCallInput<Map[K]>,
    ): Promise<ApiCallResult<Map[K]>> => {
      const prepared = routeFor(key),
        { route } = prepared;
      if (route.webhook === true) {
        throw new Error(
          `endpoint ${key} is a signed webhook endpoint: the provider signs deliveries with a server secret, so the generated client cannot call it; declare a separate endpoint for browser use`,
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
      const raw = (input ?? {}) as unknown as ApiRequestInput,
        headers: Record<string, string> = { ...options?.headers };
      for (const [name, value] of Object.entries(raw.headers ?? {})) {
        if (value !== undefined) {
          headers[name] = scalarText(value, `header "${name}"`);
        }
      }
      applyIdempotencyKey({ headers, key, route, supplied: raw.idempotencyKey });
      const init: RequestInit = { headers, method: route.method };
      const hasCsrfHeader = Object.keys(headers).some(
        (name) => name.toLowerCase() === "x-csrf-token",
      );
      if (route.cors !== undefined && !baseSameOrigin()) {
        init.credentials = route.cors.credentials ? "include" : "omit";
      }
      if (!hasCsrfHeader && baseSameOrigin()) {
        const csrfToken = readCsrfToken(options?.csrfCookieName);
        if (csrfToken !== null) {
          headers["x-csrf-token"] = csrfToken;
        }
      }
      if (raw.body !== undefined) {
        if (route.multipart === true) {
          init.body = buildFormData(raw.body);
        } else {
          headers["content-type"] = "application/json";
          init.body = JSON.stringify(raw.body);
        }
      }
      const response = await doFetch(`${baseUrl}${buildUrl(prepared, raw)}`, init);
      return (await readApiResponse(route, response, (issues) =>
        localizeValidationIssues(
          issues,
          options?.validationMessages,
          options?.locale ??
            (typeof document === "undefined" ? undefined : document.documentElement.lang),
        ),
      )) as ApiCallResult<Map[K]>;
    },
    subscribe: <K extends SseKeyOf<Map>>(
      key: K,
      handlers: SseHandlersOf<Map[K]>,
      input?: ApiCallInput<Map[K]>,
    ): SseSubscription => {
      const prepared = routeFor(key);
      return subscribeToRoute({
        baseUrl,
        handlers,
        input: input ?? {},
        key,
        openEventSource,
        prepared,
        withCredentials: prepared.route.cors?.credentials === true && !baseSameOrigin(),
      });
    },
    socket: <K extends SocketKeyOf<Map>>(
      key: K,
      handlers: SocketHandlers<ApiSocketReceive<Map[K]>>,
      input?: ApiCallInput<Map[K]>,
    ): ClientSocket<ApiSocketSend<Map[K]>> => {
      const prepared = routeFor(key);
      if (prepared.route.socket !== true) {
        throw new Error(`endpoint ${key} is not a socket endpoint: use request() instead`);
      }
      const rawInput = (input ?? {}) as unknown as ApiRequestInput;
      if (rawInput.headers !== undefined && Object.keys(rawInput.headers).length > 0) {
        throw new Error(
          `endpoint ${key} declares input.headers: a WebSocket cannot send custom headers, so socket() cannot supply them`,
        );
      }
      const factory = options?.webSocket;
      return connectSocket(
        `${baseUrl}${buildUrl(prepared, rawInput)}`,
        handlers,
        factory === undefined
          ? undefined
          : (url: string): never => factory(url) as unknown as never,
      );
    },
  };
  return client;
}
