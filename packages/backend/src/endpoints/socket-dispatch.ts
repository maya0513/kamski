import {
  applyQueuedSetCookies,
  beginRequestScope,
  flushAfter,
  hasHookCallbacks,
  notifyAfterError,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  scopedCtx,
  startChildSpan,
  type ExecutionContextLike,
} from "@kamski-js/core/internal";
import { isWithResponse, type DispatchHooks, type SocketOutput } from "@kamski-js/core";
import type { RouteEntry } from "./route-entry.ts";
import { dispatchIndexFor } from "./dispatch-index.ts";
import { declarationState } from "./declaration-state.ts";
import { resolveRequirements } from "./dispatch-shared.ts";
import { json } from "./json.ts";
import { workersSocketPair, type SocketTransport } from "../socket.ts";
import {
  acceptedResult,
  originAllowed,
  socketHandleFor,
  validatedSocketInput,
} from "./socket-dispatch-input.ts";

export type SocketDispatchResult =
  | { accepted: true; headers: Record<string, string>; setCookies: string[] }
  | { response: Response };

export interface SocketDispatchOptions<Ctx = unknown> {
  ctx: Ctx;
  execution?: ExecutionContextLike | undefined;
  hooks?: DispatchHooks<Ctx> | undefined;
  transport: SocketTransport;
}

export async function dispatchSocket<Ctx>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  routes: readonly RouteEntry<any>[],
  request: Request,
  options: SocketDispatchOptions<Ctx>,
): Promise<SocketDispatchResult | null> {
  const { canonical, matched } = dispatchIndexFor(routes as readonly RouteEntry[]).match(request);
  const match = matched.find(
    (candidate) =>
      candidate.entry.method === request.method &&
      declarationState(candidate.entry.endpoint).outputKind === "socket",
  );
  if (match === undefined) {
    return null;
  }
  if (canonical !== null) {
    return {
      response: new Response(null, { headers: { location: canonical }, status: 308 }),
    };
  }
  return acceptSocket(match.entry, match.params, request, options);
}

async function acceptSocket<Ctx>(
  entry: RouteEntry,
  params: Record<string, string | string[]>,
  request: Request,
  options: SocketDispatchOptions<Ctx>,
): Promise<SocketDispatchResult> {
  const scope = beginRequestScope(request, {
    execution: options.execution,
    transport: "socket",
  });
  scope.route = entry.path;
  const view = scopedCtx(options.ctx, scope);
  const { hooks } = options;
  if (hooks?.onAfterError !== undefined) {
    scope.onAfterError = (error, info): void => {
      notifyAfterError(hooks, {
        ctx: view,
        error,
        info,
        snapshot: requestSnapshot(request),
      });
    };
  }
  try {
    return await acceptSocketInner(entry, params, request, { ...options, ctx: view });
  } finally {
    flushAfter(scope);
  }
}

async function acceptSocketInner<Ctx>(
  entry: RouteEntry,
  params: Record<string, string | string[]>,
  request: Request,
  options: SocketDispatchOptions<Ctx>,
): Promise<SocketDispatchResult> {
  const { endpoint } = entry;
  const { hooks } = options;
  const snapshot = hooks !== undefined && hasHookCallbacks(hooks) ? requestSnapshot(request) : null;
  if (hooks !== undefined && snapshot !== null) {
    notifyRequest(hooks, { ctx: options.ctx, snapshot });
  }
  const notify = (error: unknown): void => {
    if (hooks !== undefined && snapshot !== null) {
      notifyError(hooks, { ctx: options.ctx, error, snapshot });
    }
  };
  const refuse = (response: Response): SocketDispatchResult => {
    const stamped = applyQueuedSetCookies(request, response);
    if (!stamped.headers.has("x-content-type-options")) {
      try {
        stamped.headers.set("x-content-type-options", "nosniff");
      } catch {
        const clone = new Response(stamped.body, stamped);
        clone.headers.set("x-content-type-options", "nosniff");
        return { response: clone };
      }
    }
    if (hooks !== undefined && snapshot !== null) {
      notifyResponse(hooks, { ctx: options.ctx, response: stamped, snapshot });
    }
    return { response: stamped };
  };
  if (entry.auth !== endpoint.access?.kind) {
    return refuse(json(403, { error: "forbidden" }));
  }
  if (!originAllowed(request)) {
    return refuse(json(403, { error: "forbidden" }));
  }
  let resolved: { response?: Response | undefined; values?: unknown[] | undefined };
  try {
    resolved = await resolveRequirements({
      ctx: options.ctx,
      entry,
      freshEmptyDeps: true,
      request,
      trackDeps: declarationState(endpoint).hasDeps,
    });
  } catch (error) {
    notify(error);
    return refuse(json(500, { error: "internal_error" }));
  }
  if (resolved.response !== undefined) {
    return refuse(resolved.response);
  }
  const input = validatedSocketInput(endpoint, params, request);
  if ("response" in input) {
    return refuse(input.response);
  }
  const { transport } = options;
  const output = endpoint.output as SocketOutput;
  let closed = false;
  const fail = (error: unknown): void => {
    if (closed) {
      return;
    }
    closed = true;
    notify(error);
    transport.close(1011, "internal error");
  };
  const handle = socketHandleFor({
    fail,
    isClosed: () => closed,
    output,
    setClosed: () => {
      closed = true;
    },
    transport,
  });
  let result: unknown;
  const handlerSpan = startChildSpan(
    beginRequestScope(request, { transport: "socket" }),
    "http.handler",
  );
  try {
    result = endpoint.handler(input.value, options.ctx, resolved.values, handle);
  } catch (error) {
    handlerSpan.end(error);
    notify(error);
    transport.close(1011, "internal error");
    return refuse(json(500, { error: "internal_error" }));
  }
  if (result instanceof Promise) {
    result.then(
      () => {
        handlerSpan.end();
      },
      (error: unknown) => {
        handlerSpan.end(error);
      },
    );
  } else {
    handlerSpan.end();
  }
  if (result instanceof Promise) {
    result.then(
      (value) => {
        if (value !== undefined) {
          fail(
            new TypeError("socket handler headers must arrive with the synchronous return value"),
          );
        }
      },
      (error: unknown) => {
        fail(error);
      },
    );
    return acceptedResult(endpoint, {}, [], request, refuse);
  }
  if (result === undefined) {
    return acceptedResult(endpoint, {}, [], request, refuse);
  }
  if (isWithResponse(result)) {
    const task = result.value;
    if (task instanceof Promise) {
      task.catch((error: unknown) => {
        fail(error);
      });
    } else if (task !== undefined) {
      return refuse(json(500, { error: "response_validation_failed" }));
    }
    return acceptedResult(endpoint, result.headers, result.setCookies, request, refuse);
  }
  return refuse(json(500, { error: "response_validation_failed" }));
}

async function upgradeResponse<Ctx>(
  entry: RouteEntry<Ctx>,
  params: Record<string, string | string[]>,
  request: Request,
  options: { ctx: Ctx; hooks?: DispatchHooks<Ctx> | undefined },
  pair: NonNullable<ReturnType<typeof workersSocketPair>>,
): Promise<Response> {
  const result = await acceptSocket(entry as RouteEntry, params, request, {
    ctx: options.ctx,
    hooks: options.hooks,
    transport: pair.transport,
  });
  if ("response" in result) {
    if (result.response.status !== 500) {
      pair.server.close(1008, "rejected");
    }
    return result.response;
  }
  try {
    const headers = new Headers(result.headers);
    for (const cookie of result.setCookies) {
      headers.append("set-cookie", cookie);
    }
    return new Response(null, {
      headers,
      status: 101,
      webSocket: pair.client,
    } as ResponseInit);
  } catch {
    pair.server.close(1011, "upgrade unsupported");
    return json(426, { error: "upgrade_required" });
  }
}

export async function socketResponseFor<Ctx>(
  entry: RouteEntry<Ctx>,
  request: Request,
  options: {
    ctx: Ctx;
    hooks?: DispatchHooks<Ctx> | undefined;
    params?: Record<string, string | string[]>;
  },
): Promise<Response | null> {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return json(426, { error: "upgrade_required" });
  }
  const pair = workersSocketPair();
  if (pair === null) {
    return json(426, { error: "upgrade_required" });
  }
  pair.server.accept();
  const params =
    options.params ?? dispatchIndexFor([entry]).match(request).matched[0]?.params ?? {};
  return upgradeResponse(entry, params, request, options, pair);
}

export async function dispatchSocketUpgrade<Ctx>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  routes: readonly RouteEntry<any>[],
  request: Request,
  options: { ctx: Ctx; hooks?: DispatchHooks<Ctx> | undefined },
): Promise<Response | null> {
  const pair = workersSocketPair();
  if (pair === null) {
    return json(426, { error: "upgrade_required" });
  }
  pair.server.accept();
  const { canonical, matched } = dispatchIndexFor(routes as readonly RouteEntry[]).match(request);
  const match = matched.find(
    (candidate) =>
      candidate.entry.method === request.method &&
      declarationState(candidate.entry.endpoint).outputKind === "socket",
  );
  if (match === undefined) {
    pair.server.close(1008, "not found");
    return null;
  }
  if (canonical !== null) {
    pair.server.close(1008, "not found");
    return new Response(null, { headers: { location: canonical }, status: 308 });
  }
  return upgradeResponse(match.entry as RouteEntry<Ctx>, match.params, request, options, pair);
}
