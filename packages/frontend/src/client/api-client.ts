import type { Infer, Issue, Schema, SseOutput } from "@kamski-js/backend";
import { createFormControls, type FormControls, type FormValuesOf } from "./form.ts";

export type ValidationIssue = Issue;

export class ApiError extends Error {
  public readonly status: number;
  public readonly body: unknown;

  public constructor(status: number, body: unknown) {
    super(`api request failed with status ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export class ValidationError extends ApiError {
  public readonly issues: ValidationIssue[];

  public constructor(issues: ValidationIssue[], body: unknown) {
    super(400, body);
    this.name = "ValidationError";
    this.issues = issues;
  }
}

type SchemaOutputOf<X> = X extends { readonly kamskiMultipart: true; readonly schema?: infer S }
  ? SchemaOutputOf<S>
  : X extends { readonly _output?: infer T }
    ? T
    : unknown;

type SchemaInputOf<X> = X extends { readonly kamskiMultipart: true; readonly schema?: infer S }
  ? SchemaInputOf<S>
  : X extends { readonly _input?: infer I }
    ? unknown extends I
      ? SchemaOutputOf<X>
      : I
    : SchemaOutputOf<X>;

export type ApiCallInput<E> = E extends { readonly __types?: { input: infer S } }
  ? {
      [K in keyof S as unknown extends SchemaInputOf<S[K]> ? never : K]: SchemaInputOf<S[K]>;
    }
  : Record<string, never>;

export type ApiCallOutput<E> = E extends { readonly __types?: { output: infer O } }
  ? O extends SseOutput
    ? never
    : O
  : unknown;

type SseEventMapOf<E> = E extends { readonly __types?: { output: infer O } }
  ? O extends SseOutput<infer Ev>
    ? Ev
    : never
  : never;

export type ApiCallEvents<E> =
  SseEventMapOf<E> extends Record<string, Schema<unknown>>
    ? { [K in keyof SseEventMapOf<E>]: Infer<SseEventMapOf<E>[K]> }
    : never;

export type SseHandlersOf<E> = {
  [K in keyof ApiCallEvents<E>]?: (data: ApiCallEvents<E>[K]) => void;
} & { onError?(error: unknown): void };

type SseKeyOf<Map> = {
  [K in keyof Map]: ApiCallEvents<Map[K]> extends never ? never : K;
}[keyof Map] &
  string;

export interface SseSubscription {
  close(): void;
}

export type SseListener = (event: MessageEvent<string>) => void;

export interface ApiEventSource {
  addEventListener(type: string, listener: SseListener): void;
  removeEventListener(type: string, listener: SseListener): void;
  close(): void;
}

export type ApiEventSourceFactory = (url: string) => ApiEventSource;

export interface ApiBodyField {
  array?: boolean;
  kind?: string;
  required?: boolean;
}

export interface ApiRouteData {
  key: string;
  method: string;
  path: string;
  multipart?: boolean;
  sse?: boolean;
  bodyFields?: Record<string, ApiBodyField>;
  formUnavailable?: boolean;
}

export interface ApiRequestInput {
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: unknown;
}

export type ApiFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  baseUrl?: string;
  fetch?: ApiFetch;
  headers?: Record<string, string>;
  csrfCookieName?: string;
  eventSource?: ApiEventSourceFactory;
}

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

function scalarText(value: unknown, where: string): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  throw new TypeError(`${where} must be a string, number, boolean, or bigint`);
}

function buildUrl(path: string, input: ApiRequestInput): string {
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment.startsWith("[...") && segment.endsWith("]")) {
      const name = segment.slice(4, -1),
        value = input.params?.[name];
      if (value === undefined) {
        throw new Error(`missing param "${name}" for ${path}`);
      }
      const text = scalarText(value, `param "${name}"`);
      if (text !== "") {
        segments.push(
          text
            .split("/")
            .map((part) => encodeURIComponent(part))
            .join("/"),
        );
      }
    } else if (segment.startsWith("[") && segment.endsWith("]")) {
      const name = segment.slice(1, -1),
        value = input.params?.[name];
      if (value === undefined) {
        throw new Error(`missing param "${name}" for ${path}`);
      }
      segments.push(encodeURIComponent(scalarText(value, `param "${name}"`)));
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

export function isValidationFailure(
  body: unknown,
): body is { error: "validation_failed"; issues: ValidationIssue[] } {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const record = body as Record<string, unknown>;
  return record.error === "validation_failed" && Array.isArray(record.issues);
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

function formFieldText(value: unknown, name: string): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  throw new TypeError(`body field "${name}" must be a string, number, boolean, bigint, or file`);
}

function appendFormValue(data: FormData, name: string, value: unknown): void {
  if (value instanceof Blob) {
    data.append(name, value);
    return;
  }
  data.append(name, formFieldText(value, name));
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
    byKey.set(route.key, route);
  }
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
      const route = byKey.get(key);
      if (route === undefined) {
        throw new Error(`unknown endpoint key: ${key}`);
      }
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
      const route = byKey.get(key);
      if (route === undefined) {
        throw new Error(`unknown endpoint key: ${key}`);
      }
      if (route.sse === true) {
        throw new Error(
          `endpoint ${key} is a server-sent events endpoint: use subscribe() instead of request()`,
        );
      }
      const raw = (input ?? {}) as unknown as ApiRequestInput,
        headers: Record<string, string> = { ...options?.headers },
        init: RequestInit = { headers, method: route.method };
      if (headers["x-csrf-token"] === undefined) {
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
      const route = byKey.get(key);
      if (route === undefined) {
        throw new Error(`unknown endpoint key: ${key}`);
      }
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
