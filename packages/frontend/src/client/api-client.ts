import { ApiError, isValidationFailure, ValidationError } from "./api-error.ts";
import type {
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
import { createFormControls, type FormControls, type FormValuesOf } from "./form.ts";

export {
  ApiError,
  isValidationFailure,
  ValidationError,
  type ValidationIssue,
} from "./api-error.ts";
export type {
  ApiBodyField,
  ApiCallEvents,
  ApiCallInput,
  ApiCallOutput,
  ApiClientOptions,
  ApiEventSource,
  ApiEventSourceFactory,
  ApiFetch,
  ApiRequestInput,
  ApiRouteData,
  SseHandlersOf,
  SseListener,
  SseSubscription,
} from "./api-types.ts";

export interface ApiClient<Map> {
  request<K extends keyof Map & string>(
    key: K,
    input?: ApiCallInput<Map[K]>,
  ): Promise<ApiCallOutput<Map[K]>>;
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

function buildUrl(path: string, input: ApiRequestInput): string {
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment.startsWith("[...") && segment.endsWith("]")) {
      const name = segment.slice(4, -1),
        text = scalarText(paramValue(input, name, path), `param "${name}"`);
      if (text !== "") {
        segments.push(
          text
            .split("/")
            .map((part) => encodeParamPart(part))
            .join("/"),
        );
      }
    } else if (segment.startsWith("[") && segment.endsWith("]")) {
      const name = segment.slice(1, -1),
        text = scalarText(paramValue(input, name, path), `param "${name}"`);
      segments.push(encodeParamPart(text));
    } else {
      segments.push(segment);
    }
  }
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(input.query ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined) {
          query.append(name, scalarText(item, `query "${name}"`));
        }
      }
    } else if (value !== undefined) {
      query.append(name, scalarText(value, `query "${name}"`));
    }
  }
  const qs = query.toString(),
    joined = segments.join("/");
  return qs === "" ? joined : `${joined}?${qs}`;
}

function parseBody(text: string): unknown {
  if (text === "") {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const DEFAULT_CSRF_COOKIE_NAME = "kamski_csrf";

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
  document.cookie = `${cookieName}=; Max-Age=0; Path=/`;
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

async function readResponse(response: Response): Promise<unknown> {
  const body: unknown = parseBody(await response.text());
  if (response.status === 400 && isValidationFailure(body)) {
    throw new ValidationError(body.issues, body);
  }
  if (!response.ok) {
    throw new ApiError(response.status, body);
  }
  return body;
}

export function createApiClient<Map>(
  routes: readonly ApiRouteData[],
  options?: ApiClientOptions,
): ApiClient<Map> {
  const byKey = new Map<string, ApiRouteData>();
  for (const route of routes) {
    if (byKey.has(route.key)) {
      throw new Error(`duplicate endpoint key: ${route.key}`);
    }
    byKey.set(route.key, route);
  }
  const routeFor = (key: string): ApiRouteData => {
    const route = byKey.get(key);
    if (route === undefined) {
      throw new Error(`unknown endpoint key: ${key}`);
    }
    return route;
  };
  const doFetch: ApiFetch =
      options?.fetch ??
      (async (url, init): Promise<Response> => {
        const response = await globalThis.fetch(url, init);
        return response;
      }),
    baseUrl = options?.baseUrl ?? "";
  const openEventSource: ApiEventSourceFactory =
    options?.eventSource ?? ((url: string): ApiEventSource => new EventSource(url));
  const client: ApiClient<Map> = {
    form: <K extends keyof Map & string>(key: K): FormControls<FormValuesOf<Map[K]>> => {
      const route = routeFor(key);
      if (route.formUnavailable === true) {
        throw new Error(
          `form controls are unavailable for ${key}: the endpoint body schema cannot be described`,
        );
      }
      return createFormControls<FormValuesOf<Map[K]>>(route.bodyFields);
    },
    request: async <K extends keyof Map & string>(
      key: K,
      input?: ApiCallInput<Map[K]>,
    ): Promise<ApiCallOutput<Map[K]>> => {
      const route = routeFor(key);
      if (route.sse === true) {
        throw new Error(
          `endpoint ${key} is a server-sent events endpoint: use subscribe() instead of request()`,
        );
      }
      const raw = (input ?? {}) as unknown as ApiRequestInput,
        headers: Record<string, string> = { ...options?.headers },
        init: RequestInit = { headers, method: route.method };
      const hasCsrfHeader = Object.keys(headers).some(
          (name) => name.toLowerCase() === "x-csrf-token",
        ),
        baseIsSameOrigin =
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
      const response = await doFetch(`${baseUrl}${buildUrl(route.path, raw)}`, init);
      return (await readResponse(response)) as ApiCallOutput<Map[K]>;
    },
    subscribe: <K extends SseKeyOf<Map>>(
      key: K,
      handlers: SseHandlersOf<Map[K]>,
      input?: ApiCallInput<Map[K]>,
    ): SseSubscription => {
      const route = routeFor(key);
      if (route.sse !== true) {
        throw new Error(
          `endpoint ${key} is not a server-sent events endpoint: use request() instead`,
        );
      }
      const source = openEventSource(`${baseUrl}${buildUrl(route.path, input ?? {})}`),
        registered: { listener: SseListener; type: string }[] = [],
        onSourceError = (event: MessageEvent<string>): void => {
          handlers.onError?.(event);
        };
      source.addEventListener("error", onSourceError);
      registered.push({ listener: onSourceError, type: "error" });
      for (const [name, handler] of Object.entries(handlers)) {
        if (name !== "onError" && typeof handler === "function") {
          const listener = (event: MessageEvent<string>): void => {
            try {
              const data: unknown = JSON.parse(event.data);
              handler(data);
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
