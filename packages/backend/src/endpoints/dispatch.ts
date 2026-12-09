import { readBodyValue } from "./body.ts";
import {
  isRawOutput,
  isSseOutput,
  isWithResponse,
  json,
  paramsDeclarationProblem,
  requirementDependenciesProblem,
  takeQueuedSetCookies,
  type Endpoint,
  type Requirement,
} from "./endpoint.ts";
import { typedSseResponse, type SseEventValidationError } from "../sse.ts";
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
import type { Segment } from "../routing/path.ts";
import type { Issue } from "../validation/schema.ts";

export type { Segment } from "../routing/path.ts";

export interface RouteEntry {
  method: string;
  path: string;
  segments: readonly Segment[];
  auth: string;
  endpoint: Endpoint;
}

export function route(spec: RouteEntry): RouteEntry {
  return {
    auth: spec.auth,
    endpoint: spec.endpoint,
    method: spec.method,
    path: spec.path,
    segments: spec.segments,
  };
}

interface DispatchIndex {
  byFirstSegment: Map<string, RouteEntry[]>;
  paramFirst: RouteEntry[];
  root: RouteEntry[];
}

interface IndexedEntry {
  order: number;
  entry: RouteEntry;
}

const indexCache = new WeakMap<readonly RouteEntry[], DispatchIndex>();

function mergeByOrder(a: readonly IndexedEntry[], b: readonly IndexedEntry[]): RouteEntry[] {
  const merged: RouteEntry[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a[i] as IndexedEntry;
    const y = b[j] as IndexedEntry;
    if (x.order < y.order) {
      merged.push(x.entry);
      i += 1;
    } else {
      merged.push(y.entry);
      j += 1;
    }
  }
  for (; i < a.length; i += 1) {
    merged.push((a[i] as IndexedEntry).entry);
  }
  for (; j < b.length; j += 1) {
    merged.push((b[j] as IndexedEntry).entry);
  }
  return merged;
}

function buildIndex(routes: readonly RouteEntry[]): DispatchIndex {
  const staticFirst = new Map<string, IndexedEntry[]>(),
    paramFirst: IndexedEntry[] = [],
    root: RouteEntry[] = [];
  for (const [order, entry] of routes.entries()) {
    const [first] = entry.segments;
    if (first === undefined) {
      root.push(entry);
    } else if (first.kind === "static") {
      const list = staticFirst.get(first.value);
      if (list === undefined) {
        staticFirst.set(first.value, [{ entry, order }]);
      } else {
        list.push({ entry, order });
      }
    } else {
      paramFirst.push({ entry, order });
      if (first.kind === "rest") {
        root.push(entry);
      }
    }
  }
  const byFirstSegment = new Map<string, RouteEntry[]>();
  for (const [value, list] of staticFirst) {
    byFirstSegment.set(value, mergeByOrder(list, paramFirst));
  }
  return {
    byFirstSegment,
    paramFirst: paramFirst.map((indexed) => indexed.entry),
    root,
  };
}

function candidatesFor(
  routes: readonly RouteEntry[],
  path: readonly string[],
): readonly RouteEntry[] {
  let index = indexCache.get(routes);
  if (index === undefined) {
    index = buildIndex(routes);
    indexCache.set(routes, index);
  }
  if (path.length === 0) {
    return index.root;
  }
  return index.byFirstSegment.get(path[0] as string) ?? index.paramFirst;
}

interface RawInput {
  params: Record<string, string>;
  query: Record<string, string | string[]>;
  request: Request;
}

const EMPTY_QUERY: Record<string, string | string[]> = {};

interface EndpointRun {
  ctx: unknown;
  maxBodyBytes: number;
  hooks: DispatchHooks | undefined;
  snapshot: RequestSnapshot | null;
}

async function runEndpoint(entry: RouteEntry, raw: RawInput, run: EndpointRun): Promise<Response> {
  const response = await runEndpointGuarded(entry, raw, run);
  for (const setCookie of takeQueuedSetCookies(raw.request)) {
    response.headers.append("set-cookie", setCookie);
  }
  return response;
}

async function runEndpointGuarded(
  entry: RouteEntry,
  raw: RawInput,
  run: EndpointRun,
): Promise<Response> {
  try {
    return await runEndpointChecked(entry, raw, run);
  } catch (error) {
    if (run.hooks !== undefined && run.snapshot !== null) {
      notifyError(run.hooks, { ctx: run.ctx, error, snapshot: run.snapshot });
    }
    return json(500, { error: "internal_error" });
  }
}

async function runEndpointChecked(
  entry: RouteEntry,
  raw: RawInput,
  run: EndpointRun,
): Promise<Response> {
  const { endpoint } = entry;
  if (entry.auth !== endpoint.access.kind) {
    return json(403, { error: "forbidden" });
  }
  if (endpoint.access.kind === "required" && endpoint.access.requires.length === 0) {
    return json(403, { error: "forbidden" });
  }
  if (paramsDeclarationProblem(endpoint.segments, endpoint.input.params) !== null) {
    return json(403, { error: "forbidden" });
  }
  if (
    endpoint.access.kind === "required" &&
    requirementDependenciesProblem(endpoint.access.requires) !== null
  ) {
    return json(403, { error: "forbidden" });
  }
  const resolved: unknown[] = [];
  if (endpoint.access.kind === "required") {
    const values = new Map<Requirement<unknown, unknown>>();
    for (const req of endpoint.access.requires) {
      const depValues = req.dependsOn.map((dep) => values.get(dep));
      const result = await req.resolve(raw.request, run.ctx, depValues);
      if (!result.ok) {
        return result.response;
      }
      values.set(req, result.value);
      resolved.push(result.value);
    }
  }
  const spec = endpoint.input,
    issues: Issue[] = [];
  let paramsValue: unknown = {},
    queryValue: unknown = {};
  if (spec.params !== undefined) {
    const result = spec.params.runAt(raw.params, ["params"]);
    if (result.ok) {
      paramsValue = result.value;
    } else {
      issues.push(...result.issues);
    }
  }
  if (spec.query !== undefined) {
    const result = spec.query.runAt(raw.query, ["query"]);
    if (result.ok) {
      queryValue = result.value;
    } else {
      issues.push(...result.issues);
    }
  }
  const bodyOutcome = await readBodyValue(spec.body, raw.request, run.maxBodyBytes);
  if (bodyOutcome.response !== undefined) {
    return bodyOutcome.response;
  }
  issues.push(...bodyOutcome.issues);
  if (issues.length > 0) {
    return json(400, { error: "validation_failed", issues });
  }
  const value = await endpoint.handler(
    { body: bodyOutcome.value, params: paramsValue, query: queryValue },
    run.ctx,
    resolved,
  );
  return valueResponse(endpoint.output, value, (error) => {
    if (run.hooks !== undefined && run.snapshot !== null) {
      notifyError(run.hooks, { ctx: run.ctx, error, snapshot: run.snapshot });
    }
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
  output: Endpoint["output"],
  value: unknown,
  onInvalidSseEvent: (error: SseEventValidationError) => void,
): Response {
  if (isSseOutput(output)) {
    return isAsyncIterable(value)
      ? typedSseResponse(output.events, value, onInvalidSseEvent)
      : json(500, { error: "response_validation_failed" });
  }
  if (isRawOutput(output)) {
    return value instanceof Response ? value : json(500, { error: "response_validation_failed" });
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
    maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
    url = new URL(request.url),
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
