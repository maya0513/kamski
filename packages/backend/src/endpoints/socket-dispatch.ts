import {
  applyQueuedSetCookies,
  matchSegments,
  notifyError,
  originAllowed,
  queryRecord,
  requestUrlParts,
  snapshotOf,
  splitPath,
  takeQueuedSetCookies,
  type DispatchHooks,
} from "@kamski-js/core/internal";
import { declarationState } from "./declaration-state.ts";
import { isSocketOutput, isWithResponse, json, type SocketOutput } from "./endpoint.ts";
import { suppliedResponseHeaders } from "./declaration-checks-headers.ts";
import type { SocketUpgradeResult } from "@kamski-js/core";
import { declaredHeaders, resolveRequirements, validateInputParts } from "./dispatch-shared.ts";
import type { RouteEntry } from "./route-entry.ts";
import { wireSocket, workersSocketPair, type SocketTransport } from "../socket.ts";

export interface SocketDispatchOptions {
  ctx: unknown;
  hooks?: DispatchHooks;
  transport: SocketTransport;
}

export type SocketDispatchResult = SocketUpgradeResult;

export async function dispatchSocket(
  routes: readonly RouteEntry[],
  request: Request,
  options: SocketDispatchOptions,
): Promise<SocketDispatchResult> {
  const parts = requestUrlParts(request.url);
  const path = splitPath(parts.pathname);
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
  const result = await acceptSocket({
    entry: found.entry,
    options,
    params,
    request,
    search: parts.search,
  });
  return result;
}

async function acceptSocket(args: {
  entry: RouteEntry;
  params: Record<string, string | string[]>;
  search: string;
  request: Request;
  options: SocketDispatchOptions;
}): Promise<SocketDispatchResult> {
  const { entry, options, params, request, search } = args;
  const { endpoint } = entry;
  const declarations = declarationState(endpoint);
  const rejected = (response: Response): SocketDispatchResult => ({
    response: applyQueuedSetCookies(request, response),
  });
  if (entry.auth !== endpoint.access.kind || !declarations.ok) {
    return rejected(json(403, { error: "forbidden" }));
  }
  if (!originAllowed(request)) {
    return rejected(json(403, { error: "forbidden" }));
  }
  const resolvedOutcome = await resolveRequirements({
    ctx: options.ctx,
    entry,
    freshEmptyDeps: true,
    request,
    trackDeps: true,
  });
  if ("response" in resolvedOutcome) {
    return rejected(resolvedOutcome.response);
  }
  const resolved = resolvedOutcome.values;
  const parts = validateInputParts(endpoint.input, {
    headers: () => declaredHeaders(request, declarations.headerNames),
    params,
    query: () => queryRecord(search, declarations.queryArrayKeys),
  });
  if (parts.issues !== null) {
    return rejected(json(400, { error: "validation_failed", issues: parts.issues }));
  }
  const { output } = endpoint;
  const { messages } = output as SocketOutput;
  const snapshotState = { request, snapshot: null };
  const outcome = ((): { result: unknown } | null => {
    try {
      return {
        result: wireSocket({
          handler: (socket) =>
            endpoint.handler(
              { body: undefined, headers: parts.headers, params: parts.params, query: parts.query },
              options.ctx,
              resolved,
              socket,
            ),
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
        }),
      };
    } catch {
      return null;
    }
  })();
  if (outcome === null) {
    return rejected(json(500, { error: "internal_error" }));
  }
  const { result } = outcome;
  const wrapped = isWithResponse(result) ? result : null,
    task = wrapped === null ? result : wrapped.value,
    supplied = suppliedResponseHeaders(endpoint.responseHeaders, wrapped);
  if ((task !== undefined && !(task instanceof Promise)) || supplied === null) {
    return rejected(json(500, { error: "response_validation_failed" }));
  }
  return {
    accepted: true,
    headers: supplied.headers,
    setCookies: [...supplied.setCookies, ...takeQueuedSetCookies(request)],
  };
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
  const headers = new Headers();
  for (const [name, value] of Object.entries(result.headers)) {
    headers.set(name, value);
  }
  for (const setCookie of result.setCookies) {
    headers.append("set-cookie", setCookie);
  }
  try {
    return new Response(null, {
      headers,
      status: 101,
      webSocket: pair.client,
    } as ResponseInit);
  } catch {
    pair.transport.close(1011, "upgrade unsupported");
    return json(426, { error: "upgrade_required" });
  }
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
  return response as Response;
}
