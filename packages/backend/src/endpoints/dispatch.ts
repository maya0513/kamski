import { readBodyValue } from "./body.ts";
import { declaredResponse } from "./declared-response.ts";
import { declarationState, type DeclarationState } from "./declaration-state.ts";
import { candidatesFromIndex, dispatchIndexFor, type DispatchIndex } from "./dispatch-index.ts";
import {
  isWithResponse,
  json,
  type Endpoint,
  type Requirement,
  type SseOutput,
} from "./endpoint.ts";
import { appendIssues } from "@kamski-js/validation/internal";
import {
  applyQueuedSetCookies,
  applyRequestId,
  hasHookCallbacks,
  type DispatchHooks,
  matchSegments,
  notifyError,
  notifyRequest,
  notifyResponse,
  queryRecord,
  type RequestSnapshot,
  snapshotOf,
  type SnapshotState,
  splitPath,
  withMutatedHeaders,
} from "@kamski-js/core/internal";
import { endpointContext, responseHeadersProblem } from "./declaration-checks.ts";
import { invokeWithRateLimit } from "./rate-limit.ts";
import { socketResponseFor } from "./socket-dispatch.ts";
import { typedSseResponse, type SseEventValidationError } from "../sse.ts";

import type { Issue, Result, Schema } from "@kamski-js/validation";
import type { RouteEntry } from "./route-entry.ts";

export type { Segment } from "@kamski-js/core";
export type { RouteEntry } from "./route-entry.ts";

export function defineRoute(spec: RouteEntry): RouteEntry {
  return Object.freeze({
    auth: spec.auth,
    endpoint: spec.endpoint,
    method: spec.method,
    path: spec.path,
    segments: Object.freeze([...spec.segments]),
  });
}

interface RawInput {
  params: Record<string, string>;
  query: Record<string, string | string[]>;
  request: Request;
}

const EMPTY_QUERY: Record<string, string | string[]> = {},
  EMPTY_DEPS: readonly unknown[] = Object.freeze([]),
  PARAMS_PATH: readonly string[] = Object.freeze(["params"]),
  QUERY_PATH: readonly string[] = Object.freeze(["query"]),
  HEADERS_PATH: readonly string[] = Object.freeze(["headers"]);

interface EndpointRun {
  arrayKeys: ReadonlySet<string>;
  ctx: unknown;
  declarations: DeclarationState;
  hooks: DispatchHooks | undefined;
  maxBodyBytes: number;
  snapshotState: SnapshotState;
}

function mergeIssues(issues: Issue[] | null, result: Result<unknown>): Issue[] | null {
  return result.ok ? issues : appendIssues(issues, result.issues);
}

function applyDefaultHeaders(headers: Headers, required: boolean): void {
  if (!headers.has("x-content-type-options")) {
    headers.set("x-content-type-options", "nosniff");
  }
  if (required && !headers.has("cache-control")) {
    headers.set("cache-control", "no-store");
  }
}

function notifyDispatchError(run: EndpointRun, error: unknown): void {
  if (run.hooks?.onError !== undefined) {
    notifyError(run.hooks, {
      ctx: run.ctx,
      error,
      snapshot: snapshotOf(run.snapshotState),
    });
  }
}

async function runEndpoint(entry: RouteEntry, raw: RawInput, run: EndpointRun): Promise<Response> {
  let response: Response | null = null;
  try {
    response = await runEndpointChecked(entry, raw, run);
  } catch (error) {
    notifyDispatchError(run, error);
  }
  const final = response ?? json(500, { error: "internal_error" }),
    withDefaults = withMutatedHeaders(final, (headers) => {
      applyDefaultHeaders(headers, run.declarations.required);
    });
  return applyQueuedSetCookies(raw.request, withDefaults);
}

async function runEndpointChecked(
  entry: RouteEntry,
  raw: RawInput,
  run: EndpointRun,
): Promise<Response> {
  const { endpoint } = entry,
    { declarations } = run;
  if (entry.auth !== endpoint.access.kind || !declarations.ok) {
    return json(403, { error: "forbidden" });
  }
  const resolved: unknown[] = [];
  if (endpoint.access.kind === "required") {
    const values = declarations.hasDeps ? new Map<Requirement<unknown, unknown>>() : null;
    for (const req of endpoint.access.requires) {
      let depValues: readonly unknown[] = EMPTY_DEPS;
      if (values !== null && req.dependsOn.length > 0) {
        const built: unknown[] = [];
        for (const dep of req.dependsOn) {
          built.push(values.get(dep));
        }
        depValues = built;
      }
      const result = await req.resolve(raw.request, run.ctx, depValues);
      if (!result.ok) {
        return result.response;
      }
      values?.set(req, result.value);
      resolved.push(result.value);
    }
  }
  const spec = endpoint.input;
  let issues: Issue[] | null = null;
  let paramsValue: unknown = {};
  let queryValue: unknown = {};
  let headersValue: unknown = {};
  if (spec.params !== undefined) {
    const result = spec.params.runAt(raw.params, PARAMS_PATH);
    paramsValue = result.ok ? result.value : paramsValue;
    issues = mergeIssues(issues, result);
  }
  if (spec.query !== undefined) {
    const result = spec.query.runAt(raw.query, QUERY_PATH);
    queryValue = result.ok ? result.value : queryValue;
    issues = mergeIssues(issues, result);
  }
  if (spec.headers !== undefined) {
    const result = spec.headers.runAt(
      declaredHeaders(raw.request, declarations.headerNames),
      HEADERS_PATH,
    );
    headersValue = result.ok ? result.value : headersValue;
    issues = mergeIssues(issues, result);
  }
  const bodyOutcome = await readBodyValue(spec.body, raw.request, run);
  if (bodyOutcome.response !== undefined) {
    return bodyOutcome.response;
  }
  if (bodyOutcome.issues.length > 0) {
    issues = appendIssues(issues, bodyOutcome.issues);
  }
  if (issues !== null) {
    return json(400, { error: "validation_failed", issues });
  }
  const input = {
    body: bodyOutcome.value,
    headers: headersValue,
    params: paramsValue,
    query: queryValue,
  };
  return invokeWithRateLimit({
    context: endpointContext(endpoint.method, endpoint.path),
    ctx: run.ctx,
    input,
    invoke: async (): Promise<Response> =>
      valueResponse(endpoint, await endpoint.handler(input, run.ctx, resolved), run),
    rateLimit: endpoint.rateLimit,
    request: raw.request,
    resolved,
    successStatus: endpoint.status,
  });
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function"
  );
}

function valueResponse(
  endpoint: Endpoint,
  value: unknown,
  run: EndpointRun,
): Promise<Response> | Response {
  const { declarations } = run,
    { output } = endpoint;
  if (declarations.outputKind === "sse") {
    return isAsyncIterable(value)
      ? typedSseResponse((output as SseOutput).events, value, {
          errorSchema: (output as SseOutput).error,
          ...(run.hooks?.onError === undefined
            ? {}
            : {
                onInvalidEvent: (error: SseEventValidationError): void => {
                  notifyDispatchError(run, error);
                },
              }),
        })
      : json(500, { error: "response_validation_failed" });
  }
  if (value instanceof Response) {
    return declaredResponse(endpoint, value, declarations);
  }
  if (declarations.outputKind === "raw") {
    return json(500, { error: "response_validation_failed" });
  }
  const wrapped = isWithResponse(value) ? value : null,
    checked = (output as Schema<unknown>).run(wrapped === null ? value : wrapped.value);
  if (!checked.ok) {
    return json(500, { error: "response_validation_failed" });
  }
  if (
    responseHeadersProblem(
      endpoint.responseHeaders,
      wrapped === null ? [] : Object.keys(wrapped.headers),
      [],
    ) !== null
  ) {
    return json(500, { error: "response_validation_failed" });
  }
  const response =
    endpoint.status === 204 || endpoint.status === 205
      ? new Response(null, { status: endpoint.status })
      : json(endpoint.status, checked.value);
  if (wrapped !== null) {
    for (const [name, headerValue] of Object.entries(wrapped.headers)) {
      response.headers.set(name, headerValue);
    }
    for (const setCookie of wrapped.setCookies) {
      response.headers.append("set-cookie", setCookie);
    }
  }
  return response;
}

export interface DispatchOptions {
  maxBodyBytes?: number;
  hooks?: DispatchHooks;
}

export interface DispatchRequestOptions extends DispatchOptions {
  ctx: unknown;
}

export const DEFAULT_MAX_BODY_BYTES = 1_000_000;

interface ResolvedDispatchOptions {
  ctx: unknown;
  hooks: DispatchHooks | undefined;
  maxBodyBytes: number;
}

function resolveDispatchOptions(options: DispatchRequestOptions): ResolvedDispatchOptions {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes <= 0) {
    throw new TypeError("maxBodyBytes must be a positive integer");
  }
  return { ctx: options.ctx, hooks: options.hooks, maxBodyBytes };
}

interface DispatchCoreResult {
  response: Response | null;
  snapshot: RequestSnapshot | null;
}

async function dispatchCore(
  index: DispatchIndex,
  request: Request,
  options: ResolvedDispatchOptions,
): Promise<DispatchCoreResult> {
  const { hooks } = options,
    url = new URL(request.url),
    path = splitPath(url.pathname),
    snapshotState: SnapshotState = { request, snapshot: null, url };
  if (hooks !== undefined && hasHookCallbacks(hooks)) {
    snapshotOf(snapshotState);
  }
  let pathMatched = false;
  for (const entry of candidatesFromIndex(index, path)) {
    const params = matchSegments(entry.segments, path);
    if (params !== null) {
      if (entry.method === request.method) {
        if (hooks !== undefined && snapshotState.snapshot !== null) {
          notifyRequest(hooks, { ctx: options.ctx, snapshot: snapshotState.snapshot });
        }
        const declarations = declarationState(entry.endpoint);
        const socketResponse = await socketResponseFor(entry, request, {
          ctx: options.ctx,
          ...(hooks === undefined ? {} : { hooks }),
        });
        if (socketResponse !== undefined) {
          return { response: socketResponse, snapshot: snapshotState.snapshot };
        }
        const dispatched = await runEndpoint(
          entry,
          {
            params,
            query:
              entry.endpoint.input.query === undefined
                ? EMPTY_QUERY
                : queryRecord(url, declarations.queryArrayKeys),
            request,
          },
          {
            arrayKeys: declarations.bodyArrayKeys,
            ctx: options.ctx,
            declarations,
            hooks,
            maxBodyBytes: options.maxBodyBytes,
            snapshotState,
          },
        );
        const response = applyRequestId(dispatched, snapshotState.snapshot);
        if (hooks !== undefined && snapshotState.snapshot !== null) {
          notifyResponse(hooks, {
            ctx: options.ctx,
            response,
            snapshot: snapshotState.snapshot,
          });
        }
        return { response, snapshot: snapshotState.snapshot };
      }
      pathMatched = true;
    }
  }
  if (!pathMatched) {
    return { response: null, snapshot: snapshotState.snapshot };
  }
  const response = applyRequestId(json(404, { error: "not_found" }), snapshotState.snapshot);
  applyDefaultHeaders(response.headers, false);
  if (hooks !== undefined && snapshotState.snapshot !== null) {
    notifyRequest(hooks, { ctx: options.ctx, snapshot: snapshotState.snapshot });
    notifyResponse(hooks, { ctx: options.ctx, response, snapshot: snapshotState.snapshot });
  }
  return { response, snapshot: snapshotState.snapshot };
}

export async function dispatchRequest(
  routes: readonly RouteEntry[],
  request: Request,
  options: DispatchRequestOptions,
): Promise<Response | null> {
  const { response } = await dispatchCore(
    dispatchIndexFor(routes),
    request,
    resolveDispatchOptions(options),
  );
  return response;
}

export function createDispatcher(
  routes: readonly RouteEntry[],
  ctx: unknown,
  options?: DispatchOptions,
): (request: Request) => Promise<Response> {
  const index = dispatchIndexFor(routes),
    resolved = resolveDispatchOptions({ ...options, ctx });
  return async (request: Request): Promise<Response> => {
    const { response, snapshot } = await dispatchCore(index, request, resolved);
    if (response !== null) {
      return response;
    }
    const fallback = applyRequestId(json(404, { error: "not_found" }), snapshot);
    applyDefaultHeaders(fallback.headers, false);
    if (resolved.hooks !== undefined && snapshot !== null) {
      notifyRequest(resolved.hooks, { ctx, snapshot });
      notifyResponse(resolved.hooks, { ctx, response: fallback, snapshot });
    }
    return fallback;
  };
}

function declaredHeaders(request: Request, names: readonly string[]): Record<string, string> {
  const declared: Record<string, string> = {};
  for (const name of names) {
    const value = request.headers.get(name);
    if (value !== null) {
      declared[name] = value;
    }
  }
  return declared;
}
