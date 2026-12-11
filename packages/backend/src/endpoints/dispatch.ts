import { readBodyValue } from "./body.ts";
import { candidatesFor } from "./dispatch-index.ts";
import {
  isRawOutput,
  isSseOutput,
  isWithResponse,
  json,
  paramsDeclarationProblem,
  requirementDependenciesProblem,
  type Endpoint,
  type Requirement,
} from "./endpoint.ts";
import { applyQueuedSetCookies } from "./queued-cookies.ts";
import { typedSseResponse } from "../sse.ts";
import {
  hasHookCallbacks,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  type DispatchHooks,
  type RequestSnapshot,
} from "../server/hooks.ts";
import { arrayFieldKeys, matchSegments, queryRecord, splitPath } from "../routing/match.ts";
import type { Issue, Result } from "../validation/schema.ts";
import type { RouteEntry } from "./route-entry.ts";

export type { Segment } from "../routing/path.ts";
export type { RouteEntry } from "./route-entry.ts";

export function route(spec: RouteEntry): RouteEntry {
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

const EMPTY_QUERY: Record<string, string | string[]> = {};

const PARAMS_PATH: readonly string[] = Object.freeze(["params"]);

const QUERY_PATH: readonly string[] = Object.freeze(["query"]);

interface EndpointRun {
  ctx: unknown;
  maxBodyBytes: number;
  hooks: DispatchHooks | undefined;
  snapshot: RequestSnapshot | null;
}

interface DeclarationState {
  ok: boolean;
  hasDeps: boolean;
}

const declarationCache = new WeakMap<Endpoint, DeclarationState>();

function declarationState(endpoint: Endpoint): DeclarationState {
  const cached = declarationCache.get(endpoint);
  if (cached !== undefined) {
    return cached;
  }
  const requires = endpoint.access.kind === "required" ? endpoint.access.requires : [];
  let ok = true;
  if (endpoint.access.kind === "required" && requires.length === 0) {
    ok = false;
  } else if (paramsDeclarationProblem(endpoint.segments, endpoint.input.params) !== null) {
    ok = false;
  } else if (
    endpoint.access.kind === "required" &&
    requirementDependenciesProblem(requires) !== null
  ) {
    ok = false;
  }
  const state: DeclarationState = {
    hasDeps: requires.some((req) => req.dependsOn.length > 0),
    ok,
  };
  declarationCache.set(endpoint, state);
  return state;
}

function mergeIssueList(issues: Issue[] | null, list: Issue[]): Issue[] | null {
  if (list.length === 0) {
    return issues;
  }
  const merged = [...(issues ?? []), ...list];
  if (merged.length > 100) {
    return merged.slice(0, 100);
  }
  return merged;
}

function mergeIssues(issues: Issue[] | null, result: Result<unknown>): Issue[] | null {
  return result.ok ? issues : mergeIssueList(issues, result.issues);
}

async function runEndpoint(entry: RouteEntry, raw: RawInput, run: EndpointRun): Promise<Response> {
  let response: Response | null = null;
  try {
    response = await runEndpointChecked(entry, raw, run);
  } catch (error) {
    if (run.hooks !== undefined && run.snapshot !== null) {
      notifyError(run.hooks, { ctx: run.ctx, error, snapshot: run.snapshot });
    }
  }
  const final = response ?? json(500, { error: "internal_error" });
  try {
    if (!final.headers.has("x-content-type-options")) {
      final.headers.set("x-content-type-options", "nosniff");
    }
    if (entry.endpoint.access.kind === "required" && !final.headers.has("cache-control")) {
      final.headers.set("cache-control", "no-store");
    }
    return applyQueuedSetCookies(raw.request, final);
  } catch {
    const headers = new Headers(final.headers);
    const setCookies = final.headers.getSetCookie();
    if (setCookies.length > 0) {
      headers.delete("set-cookie");
      for (const setCookie of setCookies) {
        headers.append("set-cookie", setCookie);
      }
    }
    if (!headers.has("x-content-type-options")) {
      headers.set("x-content-type-options", "nosniff");
    }
    if (entry.endpoint.access.kind === "required" && !headers.has("cache-control")) {
      headers.set("cache-control", "no-store");
    }
    return applyQueuedSetCookies(
      raw.request,
      new Response(final.body, { headers, status: final.status, statusText: final.statusText }),
    );
  }
}

async function runEndpointChecked(
  entry: RouteEntry,
  raw: RawInput,
  run: EndpointRun,
): Promise<Response> {
  const { endpoint } = entry;
  const declarations = declarationState(endpoint);
  if (entry.auth !== endpoint.access.kind || !declarations.ok) {
    return json(403, { error: "forbidden" });
  }
  const resolved: unknown[] = [];
  if (endpoint.access.kind === "required") {
    const values = declarations.hasDeps ? new Map<Requirement<unknown, unknown>>() : null;
    for (const req of endpoint.access.requires) {
      const depValues: unknown[] = [];
      if (values !== null) {
        for (const dep of req.dependsOn) {
          depValues.push(values.get(dep));
        }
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
  const bodyOutcome = await readBodyValue(spec.body, raw.request, run.maxBodyBytes);
  if (bodyOutcome.response !== undefined) {
    return bodyOutcome.response;
  }
  issues = mergeIssueList(issues, bodyOutcome.issues);
  if (issues !== null) {
    return json(400, { error: "validation_failed", issues });
  }
  const value = await endpoint.handler(
    { body: bodyOutcome.value, params: paramsValue, query: queryValue },
    run.ctx,
    resolved,
  );
  return valueResponse(endpoint.output, value, run);
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function"
  );
}

function mediaEssence(value: string | null): string {
  if (value === null) {
    return "";
  }
  const semi = value.indexOf(";");
  return (semi === -1 ? value : value.slice(0, semi)).trim().toLowerCase();
}

function valueResponse(output: Endpoint["output"], value: unknown, run: EndpointRun): Response {
  if (isSseOutput(output)) {
    return isAsyncIterable(value)
      ? typedSseResponse(output.events, value, (error) => {
          if (run.hooks !== undefined && run.snapshot !== null) {
            notifyError(run.hooks, { ctx: run.ctx, error, snapshot: run.snapshot });
          }
        })
      : json(500, { error: "response_validation_failed" });
  }
  if (isRawOutput(output)) {
    if (!(value instanceof Response)) {
      return json(500, { error: "response_validation_failed" });
    }
    const declared = mediaEssence(output.contentType),
      actual = mediaEssence(value.headers.get("content-type"));
    return actual === declared ? value : json(500, { error: "response_validation_failed" });
  }
  if (value instanceof Response) {
    return value;
  }
  const wrapped = isWithResponse(value) ? value : null,
    checked = output.run(wrapped === null ? value : wrapped.value);
  if (!checked.ok) {
    return json(500, { error: "response_validation_failed" });
  }
  const response = json(200, checked.value);
  if (wrapped !== null) {
    for (const [name, headerValue] of Object.entries(wrapped.headers)) {
      if (name.toLowerCase() === "content-type") {
        return json(500, { error: "response_validation_failed" });
      }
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

export async function dispatchRequest(
  routes: readonly RouteEntry[],
  request: Request,
  options: DispatchRequestOptions,
): Promise<Response | null> {
  const { hooks } = options,
    maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes <= 0) {
    throw new TypeError("maxBodyBytes must be a positive integer");
  }
  const url = new URL(request.url),
    path = splitPath(url.pathname),
    snapshot = hooks === undefined || !hasHookCallbacks(hooks) ? null : requestSnapshot(request);
  let pathMatched = false;
  for (const entry of candidatesFor(routes, path)) {
    const params = matchSegments(entry.segments, path);
    if (params !== null) {
      if (entry.method === request.method) {
        if (hooks !== undefined && snapshot !== null) {
          notifyRequest(hooks, { ctx: options.ctx, snapshot });
        }
        const response = await runEndpoint(
          entry,
          {
            params,
            query:
              entry.endpoint.input.query === undefined
                ? EMPTY_QUERY
                : queryRecord(url, arrayFieldKeys(entry.endpoint.input.query)),
            request,
          },
          {
            ctx: options.ctx,
            hooks,
            maxBodyBytes,
            snapshot,
          },
        );
        if (hooks !== undefined && snapshot !== null) {
          notifyResponse(hooks, { ctx: options.ctx, response, snapshot });
        }
        return response;
      }
      pathMatched = true;
    }
  }
  if (!pathMatched) {
    return null;
  }
  const response = json(404, { error: "not_found" });
  if (hooks !== undefined && snapshot !== null) {
    notifyRequest(hooks, { ctx: options.ctx, snapshot });
    notifyResponse(hooks, { ctx: options.ctx, response, snapshot });
  }
  return response;
}

export function createDispatcher(
  routes: readonly RouteEntry[],
  ctx: unknown,
  options?: DispatchOptions,
): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const response = await dispatchRequest(routes, request, { ...options, ctx });
    if (response !== null) {
      return response;
    }
    const fallback = json(404, { error: "not_found" }),
      dispatchHooks = options?.hooks;
    if (dispatchHooks !== undefined && hasHookCallbacks(dispatchHooks)) {
      const snapshot = requestSnapshot(request);
      notifyRequest(dispatchHooks, { ctx, snapshot });
      notifyResponse(dispatchHooks, { ctx, response: fallback, snapshot });
    }
    return fallback;
  };
}
