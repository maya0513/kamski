import {
  matchSegments,
  notifyError,
  queryRecord,
  snapshotOf,
  splitPath,
  type DispatchHooks,
} from "@kamski-js/core/internal";
import { declarationState } from "./declaration-state.ts";
import { isSocketOutput, json, type SocketOutput } from "./endpoint.ts";
import { declaredHeaders, resolveRequirements, validateInputParts } from "./dispatch-shared.ts";
import type { RouteEntry } from "./route-entry.ts";
import { wireSocket, workersSocketPair, type SocketTransport } from "../socket.ts";

export interface SocketDispatchOptions {
  ctx: unknown;
  hooks?: DispatchHooks;
  transport: SocketTransport;
}

export type SocketDispatchResult = { accepted: true } | { response: Response } | null;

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
    ctx: options.ctx,
    entry,
    freshEmptyDeps: true,
    request,
    trackDeps: true,
  });
  if ("response" in resolvedOutcome) {
    return resolvedOutcome;
  }
  const resolved = resolvedOutcome.values;
  const parts = validateInputParts(endpoint.input, {
    headers: () => declaredHeaders(request, declarations.headerNames),
    params,
    query: () => queryRecord(url, declarations.queryArrayKeys),
  });
  if (parts.issues !== null) {
    return { response: json(400, { error: "validation_failed", issues: parts.issues }) };
  }
  const { output } = endpoint;
  const { messages } = output as SocketOutput;
  const snapshotState = { request, snapshot: null, url };
  wireSocket({
    handler: async (socket) => {
      await endpoint.handler(
        { body: undefined, headers: parts.headers, params: parts.params, query: parts.query },
        options.ctx,
        resolved,
        socket,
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
  try {
    return new Response(null, { status: 101, webSocket: pair.client } as ResponseInit);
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
