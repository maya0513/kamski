import { isDeclaredApiError } from "./api-error.ts";
import type { ValidationMessages } from "./api-response.ts";
import {
  crossOrigin,
  requestEndpoint,
  routeFor,
  routeMap,
  type ClientState,
} from "./api-request.ts";
import type { ApiRouteData } from "./api-routes.ts";
import {
  connectSocket,
  type ApiSocket,
  type ApiWebSocketFactory,
  type SocketHandlers,
} from "./api-socket.ts";
import {
  subscribeEvents,
  type ApiEventSource,
  type ApiEventSourceFactory,
  type ApiSubscription,
} from "./api-subscribe.ts";
import type {
  ApiCallErrors,
  ApiCallEvents,
  ApiCallInput,
  ApiCallResult,
  ApiCallStreamError,
  ApiSocketReceive,
  ApiSocketSend,
} from "./api-types.ts";
import { buildUrl, type ApiCallInputData } from "./api-url.ts";
import {
  createFormControls,
  type FormControls,
  type FormFieldTypesOf,
  type FormParamsOf,
  type FormValuesOf,
} from "./form.ts";

export {
  createApiError,
  createApiEventParseError,
  createDeclaredApiError,
  createValidationError,
  isApiError,
  isApiEventParseError,
  isDeclaredApiError,
  isUnauthorized,
  isValidationError,
  isValidationFailure,
  type ApiError,
  type ApiEventParseError,
  type DeclaredApiError,
  type ValidationError,
  type ValidationFailure,
  type ValidationIssue,
  type ValidationIssueParams,
} from "./api-error.ts";
export type { ApiRouteData } from "./api-routes.ts";
export type { ApiEventSource, ApiSubscription } from "./api-subscribe.ts";
export type SseSubscription = ApiSubscription;
export interface ApiRequestInput {
  body?: unknown;
  headers?: Record<string, string | number | undefined> | undefined;
  idempotencyKey?: unknown;
  params?: Record<string, unknown> | undefined;
  query?: Record<string, unknown> | undefined;
}
export type {
  ApiCallErrors,
  ApiCallEvents,
  ApiCallHeaders,
  ApiCallInput,
  ApiCallOutput,
  ApiCallResult,
  ApiCallStreamError,
} from "./api-types.ts";
export { clearCsrfToken, readCsrfToken } from "./csrf-cookie.ts";

export type ApiFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  baseUrl?: string | undefined;
  csrfCookieName?: string | undefined;
  csrfToken?: (() => string | null | undefined) | undefined;
  eventSource?: ApiEventSourceFactory | undefined;
  fetch?: ApiFetch | undefined;
  headers?: Record<string, string> | undefined;
  locale?: string | undefined;
  validationMessages?: ValidationMessages | undefined;
  webSocket?: ApiWebSocketFactory | undefined;
}

export type ApiEventHandlers<Endpoint> = {
  [Name in keyof ApiCallEvents<Endpoint> | "onError" | "onStreamError"]?: Name extends "onError"
    ? ((error: unknown) => void) | undefined
    : Name extends "onStreamError"
      ? ((data: ApiCallStreamError<Endpoint>) => void) | undefined
      : ((data: ApiCallEvents<Endpoint>[Name & keyof ApiCallEvents<Endpoint>]) => void) | undefined;
};

type RequiredKeys<Value> = {
  [Key in keyof Value]-?: undefined extends Value[Key] ? never : Key;
}[keyof Value];

type InputArgs<Endpoint> = [RequiredKeys<ApiCallInput<Endpoint>>] extends [never]
  ? [input?: ApiCallInput<Endpoint>]
  : [input: ApiCallInput<Endpoint>];

export interface ApiClient<Endpoints = Record<string, unknown>> {
  form<Key extends keyof Endpoints & string>(
    key: Key,
  ): FormControls<
    FormValuesOf<Endpoints[Key]>,
    FormFieldTypesOf<Endpoints[Key]>,
    FormParamsOf<Endpoints[Key]>
  >;
  isDeclaredError<Key extends keyof Endpoints & string>(
    key: Key,
    error: unknown,
  ): error is ApiCallErrors<Endpoints[Key]>;
  request<Key extends keyof Endpoints & string>(
    key: Key,
    ...args: InputArgs<Endpoints[Key]>
  ): Promise<ApiCallResult<Endpoints[Key]>>;
  socket<Key extends keyof Endpoints & string>(
    key: Key,
    handlers: SocketHandlers<ApiSocketReceive<Endpoints[Key]>>,
    input?: ApiCallInput<Endpoints[Key]>,
  ): ApiSocket<ApiSocketSend<Endpoints[Key]>>;
  subscribe<Key extends keyof Endpoints & string>(
    key: Key,
    handlers: ApiEventHandlers<Endpoints[Key]>,
    input?: ApiCallInput<Endpoints[Key]>,
  ): ApiSubscription;
}

function formControls(state: ClientState, key: string): FormControls {
  const route = routeFor(state, key);
  if (route.webhook === true) {
    throw new Error(
      `endpoint ${key} is a signed webhook endpoint: declare a separate endpoint for browser use`,
    );
  }
  if (route.formUnavailable === true) {
    throw new Error(
      `form controls are unavailable for ${key}: the endpoint body schema cannot be described`,
    );
  }
  return createFormControls({
    baseUrl: state.options.baseUrl,
    bodyFields: route.bodyFields,
    multipart: route.multipart,
    path: route.path,
  });
}

function socketEndpoint(args: {
  handlers: SocketHandlers<unknown>;
  input?: ApiCallInputData | undefined;
  key: string;
  state: ClientState;
}): ApiSocket<unknown> {
  const { handlers, input, key, state } = args;
  const route = routeFor(state, key);
  if (route.socket !== true) {
    throw new Error(`endpoint ${key} is not a socket endpoint: use request() instead`);
  }
  if (input?.headers !== undefined && Object.keys(input.headers).length > 0) {
    throw new Error("a socket connection cannot send custom headers");
  }
  const url = buildUrl(state.options.baseUrl, route.path, input);
  return connectSocket(url, handlers, state.options.webSocket);
}

function subscribeEndpoint(args: {
  handlers: Record<string, unknown>;
  input?: ApiCallInputData | undefined;
  key: string;
  state: ClientState;
}): ApiSubscription {
  const { handlers, input, key, state } = args;
  const route = routeFor(state, key);
  if (route.sse !== true) {
    throw new Error(`endpoint ${key} is not a server-sent events endpoint: use request() instead`);
  }
  if (input?.headers !== undefined && Object.keys(input.headers).length > 0) {
    throw new Error("a server-sent events connection cannot send custom headers");
  }
  const url = buildUrl(state.options.baseUrl, route.path, input),
    factory =
      state.options.eventSource ??
      ((target: string, init?: { withCredentials: boolean }): ApiEventSource =>
        new globalThis.EventSource(target, init)),
    init =
      crossOrigin(state.options.baseUrl) && route.cors !== undefined
        ? { withCredentials: route.cors.credentials }
        : undefined;
  return subscribeEvents(factory(url, init), handlers);
}

export function createApiClient<Endpoints = Record<string, unknown>>(
  routes: readonly ApiRouteData[],
  options: ApiClientOptions = {},
): ApiClient<Endpoints> {
  const state: ClientState = { byKey: routeMap(routes), options };
  const client = {
    form(key: string): FormControls {
      return formControls(state, key);
    },
    isDeclaredError(key: string, error: unknown): boolean {
      routeFor(state, key);
      return isDeclaredApiError(error) && error.key === key;
    },
    async request(
      key: string,
      input?: ApiCallInputData,
    ): Promise<{ body: unknown; headers: Record<string, string | undefined> }> {
      const result = await requestEndpoint(state, key, input);
      return result;
    },
    socket(
      key: string,
      handlers: SocketHandlers<unknown>,
      input?: ApiCallInputData,
    ): ApiSocket<unknown> {
      return socketEndpoint({ handlers, input, key, state });
    },
    subscribe(
      key: string,
      handlers: Record<string, unknown>,
      input?: ApiCallInputData,
    ): ApiSubscription {
      return subscribeEndpoint({ handlers, input, key, state });
    },
  };
  return client as unknown as ApiClient<Endpoints>;
}
