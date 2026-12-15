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
  SseHandlersOf,
  SseKeyOf,
  SseListener,
  SseSubscription,
} from "./api-types.ts";
import { DEFAULT_CSRF_COOKIE_NAME } from "./csrf-cookie.ts";
import { createFormControls, type FormControls, type FormValuesOf } from "./form.ts";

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
}

function scalarText(
  value: unknown,
  where: string,
  kinds = "string, number, boolean, or bigint",
): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  throw new TypeError(`${where} must be a ${kinds}`);
}

function paramValue(input: ApiRequestInput, name: string, path: string): unknown {
  const value = input.params?.[name];
  if (value === undefined) {
    throw new Error(`missing param "${name}" for ${path}`);
  }
  return value;
}

function encodeParamPart(part: string): string {
  return part === "." || part === ".." ? part.replaceAll(".", "%2E") : encodeURIComponent(part);
}

type RouteSegment =
  | { kind: "static"; text: string }
  | { kind: "param"; name: string }
  | { kind: "catchAll"; name: string };

function parseRouteSegments(path: string): RouteSegment[] {
  return path.split("/").map((segment): RouteSegment => {
    if (segment.startsWith("[...") && segment.endsWith("]")) {
      return { kind: "catchAll", name: segment.slice(4, -1) };
    }
    if (segment.startsWith("[") && segment.endsWith("]")) {
      return { kind: "param", name: segment.slice(1, -1) };
    }
    return { kind: "static", text: segment };
  });
}

interface PreparedRoute {
  route: ApiRouteData;
  segments: RouteSegment[];
}

function buildUrl(prepared: PreparedRoute, input: ApiRequestInput): string {
  const segments: string[] = [];
  for (const segment of prepared.segments) {
    if (segment.kind === "catchAll") {
      const text = scalarText(
        paramValue(input, segment.name, prepared.route.path),
        `param "${segment.name}"`,
      );
      if (text !== "") {
        segments.push(
          text
            .split("/")
            .map((part) => encodeParamPart(part))
            .join("/"),
        );
      }
    } else if (segment.kind === "param") {
      const text = scalarText(
        paramValue(input, segment.name, prepared.route.path),
        `param "${segment.name}"`,
      );
      segments.push(encodeParamPart(text));
    } else {
      segments.push(segment.text);
    }
  }
  const joined = segments.join("/");
  if (input.query === undefined) {
    return joined;
  }
  const pairs: [string, string][] = [];
  for (const [name, value] of Object.entries(input.query)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined) {
          pairs.push([name, scalarText(item, `query "${name}"`)]);
        }
      }
    } else if (value !== undefined) {
      pairs.push([name, scalarText(value, `query "${name}"`)]);
    }
  }
  return pairs.length === 0 ? joined : `${joined}?${new URLSearchParams(pairs).toString()}`;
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
    ): SseSubscription => {
      const prepared = routeFor(key),
        { route } = prepared;
      if (route.sse !== true) {
        throw new Error(
          `endpoint ${key} is not a server-sent events endpoint: use request() instead`,
        );
      }
      const rawInput = (input ?? {}) as unknown as ApiRequestInput;
      if (rawInput.headers !== undefined && Object.keys(rawInput.headers).length > 0) {
        throw new Error(
          `endpoint ${key} declares input.headers: EventSource cannot send custom headers, so subscribe() cannot supply them`,
        );
      }
      const source = openEventSource(`${baseUrl}${buildUrl(prepared, rawInput)}`),
        registered: { listener: SseListener; type: string }[] = [];
      registerErrorListeners(source, handlers, registered);
      for (const [name, handler] of Object.entries(handlers)) {
        if (name !== "onError" && name !== "onStreamError" && typeof handler === "function") {
          const listener = (event: MessageEvent<string>): void => {
            try {
              const data: unknown = JSON.parse(event.data);
              (handler as (value: unknown) => void)(data);
            } catch (error) {
              handlers.onError?.(error);
            }
          };
          source.addEventListener(name, listener);
          registered.push({ listener, type: name });
        }
      }
      return {
        close(): void {
          for (const entry of registered) {
            source.removeEventListener(entry.type, entry.listener);
          }
          source.close();
        },
      };
    },
  };
  return client;
}

interface StreamErrorHandlers {
  onError?(error: unknown): void;
  onStreamError?(data: never): void;
}

function registerErrorListeners(
  source: ApiEventSource,
  handlers: StreamErrorHandlers,
  registered: { listener: SseListener; type: string }[],
): void {
  const onSourceError = (event: MessageEvent<string>): void => {
    if (handlers.onStreamError !== undefined && typeof event.data === "string") {
      return;
    }
    handlers.onError?.(event);
  };
  source.addEventListener("error", onSourceError);
  registered.push({ listener: onSourceError, type: "error" });
  if (handlers.onStreamError !== undefined) {
    const listener = (event: MessageEvent<string>): void => {
      if (typeof event.data !== "string") {
        return;
      }
      try {
        const data: unknown = JSON.parse(event.data);
        handlers.onStreamError?.(data as never);
      } catch (error) {
        handlers.onError?.(error);
      }
    };
    source.addEventListener("error", listener);
    registered.push({ listener, type: "error" });
  }
}
