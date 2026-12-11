import {
  applyQueuedSetCookies,
  hasHookCallbacks,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  type DispatchHooks,
} from "@kamski-js/backend/internal";

export interface HookedEntry {
  executeBackend(request: Request): Promise<Response | null>;
  getCtx?(): Promise<unknown>;
}

export async function withHooks(args: {
  entry: HookedEntry;
  errorResponse(error: unknown): Promise<Response> | Response;
  hooks: DispatchHooks | null;
  produce(request: Request): Promise<Response>;
  request: Request;
}): Promise<Response> {
  const { entry, hooks, request } = args,
    snapshot = hooks === null || !hasHookCallbacks(hooks) ? null : requestSnapshot(request);
  const state: { ctx: unknown } = { ctx: undefined };
  try {
    if (snapshot !== null) {
      state.ctx = await entry.getCtx?.();
    }
    const backendResponse = await entry.executeBackend(request);
    if (backendResponse !== null) {
      return applyQueuedSetCookies(request, backendResponse);
    }
    if (hooks !== null && snapshot !== null) {
      notifyRequest(hooks, { ctx: state.ctx, snapshot });
    }
    const response = applyQueuedSetCookies(request, await args.produce(request));
    if (hooks !== null && snapshot !== null) {
      notifyResponse(hooks, { ctx: state.ctx, response, snapshot });
    }
    return response;
  } catch (error) {
    if (hooks !== null && snapshot !== null) {
      notifyError(hooks, { ctx: state.ctx, error, snapshot });
    }
    return applyQueuedSetCookies(request, await args.errorResponse(error));
  }
}
