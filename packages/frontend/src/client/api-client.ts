import { DeclaredApiError, localizeValidationIssues } from "./api-error.ts";
import { readApiResponse } from "./api-response.ts";
import type {
  ApiCallErrors,
  ApiCallInput,
  ApiCallOutput,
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
import { buildUrl, parseRouteSegments, scalarText, type PreparedRoute } from "./api-url.ts";
import { connectSocket, type ClientSocket, type SocketHandlers } from "./api-socket.ts";

export {
  ApiError,
  DeclaredApiError,
  isUnauthorized,
  isValidationFailure,
  ValidationError,
  type UnauthorizedErrorBody,
  type ValidationFailureBody,
  type ValidationIssue,
} from "./api-error.ts";
export type { ClientSocket, SocketHandlers } from "./api-socket.ts";
export type {
  ApiBodyField,
  ApiCallEvents,
  ApiCallErrors,
  ApiCallInput,
  ApiCallOutput,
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
  ): Promise<ApiCallOutput<Map[K]>>;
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
  const byKey = new Map<string, PreparedRoute>();
  for (const route of routes) {
    if (byKey.has(route.key)) {
      throw new Error(
        `duplicate endpoint key ${JSON.stringify(route.key)}: endpoint keys are unique, so each endpoint declares its own key`,
      );
    }
    byKey.set(route.key, { route, segments: parseRouteSegments(route.path) });
  }
  const routeFor = (key: string): PreparedRoute => {
    const prepared = byKey.get(key);
    if (prepared === undefined) {
      throw new Error(
        `unknown endpoint key ${JSON.stringify(key)}: declared endpoint keys are ${[...byKey.keys()].join(", ")}`,
      );
    }
    return prepared;
  };
  const doFetch: ApiFetch =
      options?.fetch ??
      (async (url, init): Promise<Response> => {
        const response = await globalThis.fetch(url, init);
        return response;
      }),
    baseUrl = options?.baseUrl ?? "";
  let baseIsSameOrigin: boolean | null = null;
  const openEventSource: ApiEventSourceFactory =
    options?.eventSource ?? ((url: string): ApiEventSource => new EventSource(url));
  const client: ApiClient<Map> = {
    form: <K extends keyof Map & string>(key: K): FormControls<FormValuesOf<Map[K]>> => {
      const { route } = routeFor(key);
      if (route.formUnavailable === true) {
        throw new Error(
          `form controls are unavailable for ${key}: the endpoint body schema cannot be described`,
        );
      }
      return createFormControls<FormValuesOf<Map[K]>>(route.bodyFields);
    },
    isDeclaredError: <K extends keyof Map & string>(
      key: K,
      error: unknown,
    ): error is ApiCallErrors<Map[K]> => {
      routeFor(key);
      return error instanceof DeclaredApiError && error.key === key;
    },
    request: async <K extends keyof Map & string>(
      key: K,
      input?: ApiCallInput<Map[K]>,
    ): Promise<ApiCallOutput<Map[K]>> => {
      const prepared = routeFor(key),
        { route } = prepared;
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
      const init: RequestInit = { headers, method: route.method };
      const hasCsrfHeader = Object.keys(headers).some(
        (name) => name.toLowerCase() === "x-csrf-token",
      );
      baseIsSameOrigin ??=
        baseUrl === "" ||
        ("location" in globalThis &&
          new URL(baseUrl, globalThis.location.href).origin === globalThis.location.origin);
      if (!hasCsrfHeader && baseIsSameOrigin) {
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
      )) as ApiCallOutput<Map[K]>;
    },
    subscribe: <K extends SseKeyOf<Map>>(
      key: K,
      handlers: SseHandlersOf<Map[K]>,
      input?: ApiCallInput<Map[K]>,
    ): SseSubscription =>
      subscribeToRoute({
        baseUrl,
        handlers,
        input: input ?? {},
        key,
        openEventSource,
        prepared: routeFor(key),
      }),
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
