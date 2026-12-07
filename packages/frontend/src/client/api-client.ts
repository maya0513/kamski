import type { Issue } from "@kamski-js/backend";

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

type SchemaOutputOf<X> = X extends { readonly _output?: infer T } ? T : unknown;

type SchemaInputOf<X> = X extends { readonly _input?: infer I }
  ? unknown extends I
    ? SchemaOutputOf<X>
    : I
  : SchemaOutputOf<X>;

export type ApiCallInput<E> = E extends { readonly __types?: { input: infer S } }
  ? {
      [K in keyof S as unknown extends SchemaInputOf<S[K]> ? never : K]: SchemaInputOf<S[K]>;
    }
  : Record<string, never>;

export type ApiCallOutput<E> = E extends { readonly __types?: { output: infer O } } ? O : unknown;

export interface ApiRouteData {
  key: string;
  method: string;
  path: string;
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
}

export interface ApiClient<Map> {
  request<K extends keyof Map & string>(
    key: K,
    input?: ApiCallInput<Map[K]>,
  ): Promise<ApiCallOutput<Map[K]>>;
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

function isValidationFailure(
  body: unknown,
): body is { error: "validation_failed"; issues: ValidationIssue[] } {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const record = body as Record<string, unknown>;
  return record.error === "validation_failed" && Array.isArray(record.issues);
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
  const client: ApiClient<Map> = {
    request: async <K extends keyof Map & string>(
      key: K,
      input?: ApiCallInput<Map[K]>,
    ): Promise<ApiCallOutput<Map[K]>> => {
      const route = byKey.get(key);
      if (route === undefined) {
        throw new Error(`unknown endpoint key: ${key}`);
      }
      const raw = (input ?? {}) as unknown as ApiRequestInput,
        headers: Record<string, string> = { ...options?.headers },
        init: RequestInit = { headers, method: route.method };
      if (raw.body !== undefined) {
        headers["content-type"] = "application/json";
        init.body = JSON.stringify(raw.body);
      }
      const response = await doFetch(`${baseUrl}${buildUrl(route.path, raw)}`, init);
      return (await readResponse(response)) as ApiCallOutput<Map[K]>;
    },
  };
  return client;
}
