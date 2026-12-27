import { readBodyValue, readWebhookBodyValue } from "./body.ts";
import {
  applyCorsActualHeaders,
  corsActualDecision,
  corsForbiddenResponse,
  corsPreflightResponse,
  isCorsPreflight,
} from "./cors.ts";
import {
  csvValueResponse,
  declaredResponse,
  isAsyncIterable,
  noContentValueResponse,
} from "./declared-response.ts";
import { declarationState, type DeclarationState } from "./declaration-state.ts";
import { candidatesFromIndex, dispatchIndexFor, type DispatchIndex } from "./dispatch-index.ts";
import {
  isMultipartBody,
  isWithResponse,
  json,
  type Endpoint,
  type SseOutput,
} from "./endpoint.ts";
import { appendIssues } from "@kamski-js/validation/internal";
import {
  applyQueuedSetCookies,
  assertPositiveInteger,
  applyRequestId,
  hasHookCallbacks,
  type DispatchHooks,
  matchSegments,
  notifyError,
  notifyRequest,
  notifyResponse,
  queryRecord,
  requestUrlParts,
  type RequestSnapshot,
  snapshotOf,
  type SnapshotState,
  splitPath,
  withMutatedHeaders,
} from "@kamski-js/core/internal";
import { endpointContext } from "./declaration-checks.ts";
import {
  applySuppliedResponseHeaders,
  suppliedResponseHeaders,
} from "./declaration-checks-headers.ts";
import { invokeWithIdempotency } from "./idempotency.ts";
import { invokeWithRateLimits } from "./rate-limit.ts";
import { socketResponseFor } from "./socket-dispatch.ts";
import {
  applyDefaultHeaders,
  declaredHeaders,
  notFoundResponse,
  resolveRequirements,
  validateInputParts,
} from "./dispatch-shared.ts";
import { typedSseResponse, type SseEventValidationError } from "../sse.ts";

import type { Schema } from "@kamski-js/validation";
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
  params: Record<string, string | string[]>;
  query: Record<string, string | string[]>;
  request: Request;
}

const EMPTY_QUERY: Record<string, string | string[]> = {};

interface EndpointRun {
  arrayKeys: ReadonlySet<string>;
  ctx: unknown;
  declarations: DeclarationState;
  hooks: DispatchHooks | undefined;
  maxBodyBytes: number;
  snapshotState: SnapshotState;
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
      applyCorsActualHeaders(headers, entry.endpoint, raw.request);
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
  if (corsActualDecision(endpoint, raw.request) === "forbidden") {
    return corsForbiddenResponse();
  }
  if (entry.auth !== endpoint.access.kind || !declarations.ok) {
    return json(403, { error: "forbidden" });
  }
  const resolvedOutcome = await resolveRequirements({
    ctx: run.ctx,
    entry,
    freshEmptyDeps: false,
    request: raw.request,
    trackDeps: declarations.hasDeps,
  });
  if ("response" in resolvedOutcome) {
    return resolvedOutcome.response;
  }
  const resolved = resolvedOutcome.values,
    spec = endpoint.input,
    parts = validateInputParts(spec, {
      headers: () => declaredHeaders(raw.request, declarations.headerNames),
      params: raw.params,
      query: () => raw.query,
    });
  let { issues } = parts;
  const bodyOutcome =
    endpoint.webhook !== undefined && spec.body !== undefined && !isMultipartBody(spec.body)
      ? await readWebhookBodyValue(spec.body, raw.request, {
          arrayKeys: run.arrayKeys,
          ctx: run.ctx,
          maxBodyBytes: run.maxBodyBytes,
          notifyVerifyError: (error: unknown): void => {
            notifyDispatchError(run, error);
          },
          webhook: endpoint.webhook,
        })
      : await readBodyValue(spec.body, raw.request, run);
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
    headers: parts.headers,
    params: parts.params,
    query: parts.query,
  };
  const context = endpointContext(endpoint.method, endpoint.path);
  return invokeWithIdempotency({
    context,
    ctx: run.ctx,
    declaredHeaderNames: declarations.headerNames,
    endpoint,
    input,
    invoke: (): Promise<Response> =>
      invokeWithRateLimits({
        context,
        ctx: run.ctx,
        input,
        invoke: async (): Promise<Response> =>
          valueResponse(endpoint, await endpoint.handler(input, run.ctx, resolved), run),
        rateLimits: endpoint.rateLimits,
        request: raw.request,
        resolved,
        successStatus: endpoint.status,
      }),
    notifyStoreError: (error: unknown): void => {
      notifyDispatchError(run, error);
    },
    request: raw.request,
    resolved,
  });
}

function valueResponse(
  endpoint: Endpoint,
  value: unknown,
  run: EndpointRun,
): Promise<Response> | Response {
  const { declarations } = run,
    { output } = endpoint;
  if (declarations.outputKind === "sse") {
    const wrapped = isWithResponse(value) ? value : null,
      source = wrapped === null ? value : wrapped.value,
      supplied = suppliedResponseHeaders(endpoint.responseHeaders, wrapped);
    if (!isAsyncIterable(source) || supplied === null) {
      return json(500, { error: "response_validation_failed" });
    }
    const response = typedSseResponse((output as SseOutput).events, source, {
      errorSchema: (output as SseOutput).error,
      ...(run.hooks?.onError === undefined
        ? {}
        : {
            onInvalidEvent: (error: SseEventValidationError): void => {
              notifyDispatchError(run, error);
            },
          }),
    });
    return withMutatedHeaders(response, (headers) => {
      applySuppliedResponseHeaders(headers, supplied);
    });
  }
  if (value instanceof Response) {
    return declaredResponse(endpoint, value, declarations);
  }
  if (declarations.outputKind === "csv") {
    return csvValueResponse(endpoint, value);
  }

  if (declarations.outputKind === "raw") {
    return json(500, { error: "response_validation_failed" });
  }
  if (declarations.outputKind === "no-content") {
    return noContentValueResponse(endpoint, value);
  }
  const wrapped = isWithResponse(value) ? value : null,
    checked = (output as Schema<unknown>).run(wrapped === null ? value : wrapped.value);
  if (!checked.ok) {
    return json(500, { error: "response_validation_failed" });
  }
  const supplied = suppliedResponseHeaders(endpoint.responseHeaders, wrapped);
  if (supplied === null) {
    return json(500, { error: "response_validation_failed" });
  }
  const response = json(endpoint.status, checked.value);
  applySuppliedResponseHeaders(response.headers, supplied);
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
  assertPositiveInteger("maxBodyBytes", maxBodyBytes);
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
    parts = requestUrlParts(request.url),
    path = splitPath(parts.pathname),
    snapshotState: SnapshotState = { request, snapshot: null };
  if (hooks !== undefined && hasHookCallbacks(hooks)) {
    snapshotOf(snapshotState);
  }
  const pathMatchedEntries: RouteEntry[] = [];
  for (const entry of candidatesFromIndex(index, path)) {
    const params = matchSegments(entry.segments, path);
    if (params !== null) {
      pathMatchedEntries.push(entry);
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
                : queryRecord(parts.search, declarations.queryArrayKeys),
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
    }
  }
  if (pathMatchedEntries.length > 0 && isCorsPreflight(request)) {
    if (hooks !== undefined && snapshotState.snapshot !== null) {
      notifyRequest(hooks, { ctx: options.ctx, snapshot: snapshotState.snapshot });
    }
    const response = applyRequestId(
      corsPreflightResponse(pathMatchedEntries, request),
      snapshotState.snapshot,
    );
    if (hooks !== undefined && snapshotState.snapshot !== null) {
      notifyResponse(hooks, { ctx: options.ctx, response, snapshot: snapshotState.snapshot });
    }
    return { response, snapshot: snapshotState.snapshot };
  }
  if (pathMatchedEntries.length === 0) {
    return { response: null, snapshot: snapshotState.snapshot };
  }
  const response = notFoundResponse(snapshotState.snapshot, hooks, options.ctx);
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
    return notFoundResponse(snapshot, resolved.hooks, ctx);
  };
}
