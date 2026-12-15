import {
  applyQueuedSetCookies,
  applyRequestId,
  hasHookCallbacks,
  healthResponse,
  type HealthDeclaration,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  type DispatchHooks,
} from "@kamski-js/core/internal";

export interface HookedEntry {
  executeBackend(request: Request): Promise<Response | null>;
  getCtx?(): Promise<unknown>;
  health?: HealthDeclaration<never> | null;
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
    if (entry.health !== undefined && entry.health !== null) {
      const health = await healthResponse(entry.health, request, async () => {
        state.ctx ??= await entry.getCtx?.();
        return state.ctx;
      });
      if (health !== null) {
        const response = applyQueuedSetCookies(request, applyRequestId(health, snapshot));
        if (hooks !== null && snapshot !== null) {
          notifyRequest(hooks, { ctx: state.ctx, snapshot });
          notifyResponse(hooks, { ctx: state.ctx, response, snapshot });
        }
        return response;
      }
    }
    const backendResponse = await entry.executeBackend(request);
    if (backendResponse !== null) {
      return applyQueuedSetCookies(request, applyRequestId(backendResponse, snapshot));
    }
    if (hooks !== null && snapshot !== null) {
      notifyRequest(hooks, { ctx: state.ctx, snapshot });
    }
    const response = applyQueuedSetCookies(
      request,
      applyRequestId(await args.produce(request), snapshot),
    );
    if (hooks !== null && snapshot !== null) {
      notifyResponse(hooks, { ctx: state.ctx, response, snapshot });
    }
    return response;
  } catch (error) {
    if (hooks !== null && snapshot !== null) {
      notifyError(hooks, { ctx: state.ctx, error, snapshot });
    }
    return applyQueuedSetCookies(
      request,
      applyRequestId(await args.errorResponse(error), snapshot),
    );
  }
}
