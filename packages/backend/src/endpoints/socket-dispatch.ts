import { appendIssues } from "@kamski-js/validation/internal";
import type { Issue, Result } from "@kamski-js/validation";
import {
  matchSegments,
  notifyError,
  queryRecord,
  snapshotOf,
  splitPath,
  type DispatchHooks,
} from "@kamski-js/core/internal";
import { declarationState } from "./declaration-state.ts";
import { isSocketOutput, json, type Requirement } from "./endpoint.ts";
import type { RouteEntry } from "./route-entry.ts";
import { wireSocket, workersSocketPair, type SocketTransport } from "../socket.ts";

export interface SocketDispatchOptions {
  ctx: unknown;
  hooks?: DispatchHooks;
  transport: SocketTransport;
}

export type SocketDispatchResult = { accepted: true } | { response: Response } | null;

const PARAMS_PATH: readonly string[] = Object.freeze(["params"]),
  QUERY_PATH: readonly string[] = Object.freeze(["query"]),
  HEADERS_PATH: readonly string[] = Object.freeze(["headers"]);

function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) {
    return true;
  }
  try {
    const host = request.headers.get("host") ?? new URL(request.url).host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function dispatchSocket(
  routes: readonly RouteEntry[],
  request: Request,
  options: SocketDispatchOptions,
): Promise<SocketDispatchResult> {
  const url = new URL(request.url);
  const path = splitPath(url.pathname);
  const found = routes
    .map((entry) => ({ entry, params: matchSegments(entry.segments, path) }))
    .find(
      (candidate) =>
        candidate.params !== null &&
        candidate.entry.method === request.method &&
        isSocketOutput(candidate.entry.endpoint.output),
    );
  const params = found?.params;
  if (found === undefined || params === undefined || params === null) {
    return null;
  }
  const result = await acceptSocket({ entry: found.entry, options, params, request, url });
  return result;
}

async function acceptSocket(args: {
  entry: RouteEntry;
  params: Record<string, string>;
  url: URL;
  request: Request;
  options: SocketDispatchOptions;
}): Promise<SocketDispatchResult> {
  const { entry, options, params, request, url } = args;
  const { endpoint } = entry;
  const declarations = declarationState(endpoint);
  if (entry.auth !== endpoint.access.kind || !declarations.ok) {
    return { response: json(403, { error: "forbidden" }) };
  }
  if (!originAllowed(request)) {
    return { response: json(403, { error: "forbidden" }) };
  }
  const resolvedOutcome = await resolveRequirements({
    entry,
    hasDeps: declarations.hasDeps,
    options,
    request,
  });
  if ("response" in resolvedOutcome) {
    return resolvedOutcome;
  }
  const resolved = resolvedOutcome.values;
  const spec = endpoint.input;
  const issueState: { issues: Issue[] | null } = { issues: null };
  const merge = (result: Result<unknown>): unknown => {
    if (!result.ok) {
      issueState.issues = appendIssues(issueState.issues, result.issues);
      return {};
    }
    return result.value;
  };
  const paramsValue =
    spec.params === undefined ? {} : merge(spec.params.runAt(params, PARAMS_PATH));
  const queryValue =
    spec.query === undefined
      ? {}
      : merge(spec.query.runAt(queryRecord(url, declarations.queryArrayKeys), QUERY_PATH));
  const headersRecord: Record<string, string> = {};
  for (const name of declarations.headerNames) {
    const value = request.headers.get(name);
    if (value !== null) {
      headersRecord[name] = value;
    }
  }
  const headersValue =
    spec.headers === undefined ? {} : merge(spec.headers.runAt(headersRecord, HEADERS_PATH));
  if (issueState.issues !== null) {
    return { response: json(400, { error: "validation_failed", issues: issueState.issues }) };
  }
  const { output } = endpoint;
  const messages = isSocketOutput(output) ? output.messages : null;
  if (messages === null) {
    return { response: json(500, { error: "internal_error" }) };
  }
  const snapshotState = { request, snapshot: null, url };
  wireSocket({
    handler: async (socket) => {
      await endpoint.handler(
        { body: undefined, headers: headersValue, params: paramsValue, query: queryValue, socket },
        options.ctx,
        resolved,
      );
    },
    onError: (error) => {
      if (options.hooks?.onError !== undefined) {
        notifyError(options.hooks, {
          ctx: options.ctx,
          error,
          snapshot: snapshotOf(snapshotState),
        });
      }
    },
    receive: messages.receive,
    send: messages.send,
    transport: options.transport,
  });
  return { accepted: true };
}

export async function dispatchSocketUpgrade(
  routes: readonly RouteEntry[],
  request: Request,
  options: { ctx: unknown; hooks?: DispatchHooks },
): Promise<Response | null> {
  const pair = workersSocketPair();
  if (pair === null) {
    return json(426, { error: "upgrade_required" });
  }
  const result = await dispatchSocket(routes, request, { ...options, transport: pair.transport });
  if (result === null) {
    pair.transport.close(1008, "not found");
    return null;
  }
  if ("response" in result) {
    pair.transport.close(1008, "rejected");
    return result.response;
  }
  return new Response(null, { status: 101, webSocket: pair.client } as ResponseInit);
}

async function resolveRequirements(args: {
  entry: RouteEntry;
  hasDeps: boolean;
  request: Request;
  options: SocketDispatchOptions;
}): Promise<{ values: unknown[] } | { response: Response }> {
  const { entry, hasDeps, options, request } = args;
  if (entry.endpoint.access.kind !== "required") {
    return { values: [] };
  }
  const values = hasDeps ? new Map<Requirement<unknown, unknown>>() : null;
  const resolved: unknown[] = [];
  const step = async (index: number): Promise<{ response: Response } | null> => {
    const req =
      entry.endpoint.access.kind === "required" ? entry.endpoint.access.requires[index] : undefined;
    if (req === undefined) {
      return null;
    }
    const depValues =
      values !== null && req.dependsOn.length > 0
        ? req.dependsOn.map((dep) => values.get(dep))
        : [];
    const result = await req.resolve(request, options.ctx, depValues);
    if (!result.ok) {
      return { response: result.response };
    }
    values?.set(req, result.value);
    resolved.push(result.value);
    return step(index + 1);
  };
  const failure = await step(0);
  return failure ?? { values: resolved };
}

export async function socketResponseFor(
  entry: RouteEntry,
  request: Request,
  options: { ctx: unknown; hooks?: DispatchHooks },
): Promise<Response | undefined> {
  if (!isSocketOutput(entry.endpoint.output)) {
    return undefined;
  }
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return json(426, { error: "upgrade_required" });
  }
  const response = await dispatchSocketUpgrade([entry], request, options);
  return response ?? json(404, { error: "not_found" });
}
