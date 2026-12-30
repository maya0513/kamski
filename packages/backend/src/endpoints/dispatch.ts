import type { DispatchHooks } from "@kamski-js/core";
import { notifyError, withScopeSpan, type ExecutionContextLike } from "@kamski-js/core/internal";
import {
  createDispatchState,
  finishDispatch,
  notFoundResponse,
  type DispatchBase,
  type DispatchState,
} from "./dispatch-state.ts";
import type { Endpoint } from "./endpoint.ts";
import type { RouteEntry } from "./route-entry.ts";
import { dispatchIndexFor, type MatchedEntry } from "./dispatch-index.ts";
import { declarationState } from "./declaration-state.ts";
import { endpointContext, resolveRequirements } from "./dispatch-shared.ts";
import { bodyMediaTypeAccepted, readBodyBytes, verifyWebhookSignature } from "./body.ts";
import { corsOriginAllowed, corsPreflightResponse, isCorsPreflight, isSameOrigin } from "./cors.ts";
import {
  claimIdempotency,
  prepareIdempotency,
  releaseIdempotency,
  settleIdempotency,
} from "./idempotency.ts";
import { rateLimitGate, settleRateLimits } from "./rate-limit.ts";
import { handlerResultResponse } from "./handler-result.ts";
import { requirementDependenciesProblem } from "./declaration-checks.ts";
import { endpointDeclaration, type EndpointDeclarationData } from "./introspection.ts";
import { json } from "./json.ts";
import { socketResponseFor } from "./socket-dispatch.ts";
import { stampResponse, validatedInput } from "./dispatch-input.ts";
import { assertCacheInvalidationBound, invalidateAfterSuccess } from "./cache-invalidation.ts";
import {
  formDocumentResponse,
  htmlErrorResponse,
  isFormNavigation,
  transportRefusal,
} from "./transport.ts";

export type { RouteEntry } from "./route-entry.ts";
export { defineRoute, routeEntries } from "../routing/route-table.ts";

export const DEFAULT_MAX_BODY_BYTES = 1_000_000;

export interface DispatchOptions<Ctx = unknown> {
  execution?: ExecutionContextLike | undefined;
  hooks?: DispatchHooks<Ctx> | undefined;
  invalidateCache?: ((tags: readonly string[]) => Promise<void>) | undefined;
  maxBodyBytes?: number | undefined;
}

export interface Dispatcher<Ctx = unknown> {
  (request: Request): Promise<Response>;
  declarations: EndpointDeclarationData[];
  readonly __ctx?: Ctx | undefined;
}

function assertMaxBodyBytes(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_MAX_BODY_BYTES;
  }
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error("maxBodyBytes must be a positive integer");
  }
  return value;
}

export function createDispatcher<Ctx>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  routes: readonly RouteEntry<any>[],
  ctx: Ctx,
  options: DispatchOptions<Ctx> = {},
): Dispatcher<Ctx> {
  const maxBodyBytes = assertMaxBodyBytes(options.maxBodyBytes);
  if (options.invalidateCache === undefined) {
    assertCacheInvalidationBound(routes.map((entry) => entry.endpoint));
  }
  const dispatch = (async (request: Request): Promise<Response> => {
    const response = await dispatchInternal(routes, request, {
      ctx,
      execution: options.execution,
      hooks: options.hooks,
      invalidateCache: options.invalidateCache,
      maxBodyBytes,
    });
    return (
      response ??
      notFoundResponse(request, {
        ctx,
        execution: options.execution,
        hooks: options.hooks,
        invalidateCache: options.invalidateCache,
        maxBodyBytes,
      })
    );
  }) as Dispatcher<Ctx>;
  dispatch.declarations = routes.map((entry) => endpointDeclaration(entry.endpoint));
  return dispatch;
}

export async function dispatchRequest<Ctx>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  routes: readonly RouteEntry<any>[],
  request: Request,
  options: { ctx: Ctx } & DispatchOptions<Ctx>,
): Promise<Response | null> {
  return dispatchInternal(routes, request, {
    ctx: options.ctx,
    execution: options.execution,
    hooks: options.hooks,
    invalidateCache: options.invalidateCache,
    maxBodyBytes: assertMaxBodyBytes(options.maxBodyBytes),
  });
}

async function dispatchInternal<Ctx>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  routes: readonly RouteEntry<any>[],
  request: Request,
  base: DispatchBase<Ctx>,
): Promise<Response | null> {
  const { canonical, matched } = dispatchIndexFor(routes as readonly RouteEntry[]).match(request);
  if (matched.length === 0) {
    return null;
  }
  const state = createDispatchState(request, base);
  state.scope.route = (matched[0] as MatchedEntry).entry.path;
  let response: Response;
  try {
    response =
      canonical === null
        ? await routeResponse(matched, request, state)
        : new Response(null, { headers: { location: canonical }, status: 308 });
  } catch (error) {
    notifyDispatchError(state, error);
    const match = matched.find((candidate) => candidate.entry.method === request.method);
    response =
      match !== undefined && isFormNavigation(match.entry.endpoint, request)
        ? htmlErrorResponse(500, "The submission could not be completed.")
        : json(500, { error: "internal_error" });
  }
  const stamped = stampResponse(response, request, state, matched);
  return finishDispatch(state, stamped);
}

function notifyDispatchError<Ctx>(state: DispatchState<Ctx>, error: unknown): void {
  if (state.hooks !== undefined && state.snapshot !== null) {
    notifyError(state.hooks, { ctx: state.ctx, error, snapshot: state.snapshot });
  }
}

async function routeResponse<Ctx>(
  matched: MatchedEntry[],
  request: Request,
  state: DispatchState<Ctx>,
): Promise<Response> {
  const explicitOptions = matched.some((match) => match.entry.method === "OPTIONS");
  if (isCorsPreflight(request) && !explicitOptions) {
    return corsPreflightResponse(
      matched.map((match) => match.entry),
      request,
    );
  }
  const match = matched.find((candidate) => candidate.entry.method === request.method);
  if (match === undefined) {
    return json(404, { error: "not_found" });
  }
  return endpointResponse(match, request, state);
}

function forgedAccess(endpoint: Endpoint, entry: RouteEntry): boolean {
  if (entry.auth !== endpoint.access?.kind) {
    return true;
  }
  if (endpoint.access.kind === "required") {
    if (endpoint.access.requires.length === 0) {
      return true;
    }
    if (requirementDependenciesProblem(endpoint.access.requires) !== null) {
      return true;
    }
  }
  const paramNames = endpoint.segments
    .filter((segment) => segment.kind !== "static")
    .map((segment) => segment.name);
  const declared =
    endpoint.input?.params?.description?.kind === "object"
      ? Object.keys(endpoint.input.params.description.shape)
      : [];
  return paramNames.some((name) => !declared.includes(name));
}

async function endpointResponse<Ctx>(
  match: MatchedEntry,
  request: Request,
  state: DispatchState<Ctx>,
): Promise<Response> {
  const { entry, params } = match;
  const { endpoint } = entry;
  if (forgedAccess(endpoint, entry)) {
    return json(403, { error: "forbidden" });
  }
  const gate = transportRefusal(endpoint, request);
  if (gate.formNavigation) {
    state.scope.transport = "form";
  }
  if (gate.response !== null) {
    return gate.response;
  }
  const response = await acceptedEndpointResponse(match, request, state, gate.formNavigation);
  return gate.formNavigation ? formDocumentResponse(endpoint, params, response) : response;
}

async function acceptedEndpointResponse<Ctx>(
  match: MatchedEntry,
  request: Request,
  state: DispatchState<Ctx>,
  formNavigation: boolean,
): Promise<Response> {
  const { entry, params } = match;
  const { endpoint } = entry;
  const corsRefused = corsActualRefusal(endpoint, request);
  if (corsRefused !== null) {
    return corsRefused;
  }
  const kind = declarationState(endpoint).outputKind;
  if (kind === "socket") {
    state.scope.transport = "socket";
    const response = await socketResponseFor(entry, request, {
      ctx: state.ctx,
      hooks: state.hooks,
      params,
    });
    return response as Response;
  }
  const body = endpoint.input?.body;
  let bodyBytes: Uint8Array | null = null;
  if (body !== undefined) {
    const read = await readBodyBytes(request, state.maxBodyBytes);
    if ("response" in read) {
      return read.response;
    }
    bodyBytes = read.bytes;
  }
  if (endpoint.webhook !== undefined && bodyBytes !== null) {
    const refused = await verifyWebhookSignature(bodyBytes, request, {
      ctx: state.ctx,
      notifyVerifyError: (error) => {
        notifyDispatchError(state, error);
      },
      webhook: endpoint.webhook,
    });
    if (refused !== null) {
      return refused;
    }
  }
  const resolved = await resolveRequirements({
    ctx: state.ctx,
    entry,
    freshEmptyDeps: false,
    request,
    trackDeps: declarationState(endpoint).hasDeps,
  });
  if (resolved.response !== undefined) {
    return resolved.response;
  }
  if (
    body !== undefined &&
    bodyBytes !== null &&
    bodyBytes.length > 0 &&
    !bodyMediaTypeAccepted(body, request, formNavigation) &&
    endpoint.webhook === undefined
  ) {
    return json(415, { error: "unsupported_media_type" });
  }
  const input = await validatedInput(
    endpoint,
    params,
    request,
    bodyBytes,
    state.maxBodyBytes,
    formNavigation,
  );
  if ("response" in input) {
    return input.response;
  }
  return handlerResponse(endpoint, input.value, request, resolved.values, state);
}

async function handlerResponse<Ctx>(
  endpoint: Endpoint,
  input: { body?: unknown; headers: unknown; params: unknown; query: unknown },
  request: Request,
  resolved: readonly unknown[],
  state: DispatchState<Ctx>,
): Promise<Response> {
  const context = endpointContext(endpoint);
  const prepared = await prepareIdempotency({
    context,
    ctx: state.ctx,
    declaredHeaderNames: declarationState(endpoint).headerNames,
    endpoint,
    input,
    notifyStoreError: (error) => {
      notifyDispatchError(state, error);
    },
    request,
    resolved,
  });
  if (prepared.kind === "response") {
    return prepared.response;
  }
  const gate = await rateLimitGate({
    context,
    ctx: state.ctx,
    input: input as never,
    now: Date.now(),
    rateLimits: declarationState(endpoint).rateLimits ?? [],
    request,
    resolved,
  });
  if (gate.denial !== null) {
    return gate.denial;
  }
  const duplicate = await claimIdempotency(prepared);
  if (duplicate !== null) {
    return duplicate;
  }
  let response: Response;
  try {
    const result: unknown = await withScopeSpan(state.scope, "http.handler", {}, async () => {
      const value: unknown = await endpoint.handler(input, state.ctx, resolved);
      return value;
    });
    response = await handlerResultResponse(endpoint, result, {
      notifyInvalidEvent: (error) => {
        notifyDispatchError(state, error);
      },
    });
    await invalidateAfterSuccess({
      endpoint,
      input,
      invalidateCache: state.invalidateCache,
      response,
      result,
    });
    await settleRateLimits({
      now: Date.now(),
      prepared: gate.prepared,
      response,
      successStatus: endpoint.status,
    });
  } catch (error) {
    await releaseIdempotency(prepared);
    throw error;
  }
  await settleIdempotency(prepared, response);
  return response;
}

function corsActualRefusal(endpoint: Endpoint, request: Request): Response | null {
  if (endpoint.cors === undefined) {
    return null;
  }
  const origin = request.headers.get("origin");
  if (origin === null || isSameOrigin(request, origin)) {
    return null;
  }
  return corsOriginAllowed(endpoint, origin) ? null : json(403, { error: "cors_forbidden" });
}
