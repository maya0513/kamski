import type { DispatchHooks, RequestSnapshot } from "@kamski-js/core";
import {
  beginRequestScope,
  flushAfter,
  hasHookCallbacks,
  notifyAfterError,
  notifyRequest,
  notifyResponse,
  scopedCtx,
  type ExecutionContextLike,
  type RequestScope,
} from "@kamski-js/core/internal";
import { stampResponse } from "./dispatch-input.ts";
import { json } from "./json.ts";

export interface DispatchBase<Ctx> {
  ctx: Ctx;
  execution: ExecutionContextLike | undefined;
  hooks: DispatchHooks<Ctx> | undefined;
  invalidateCache: ((tags: readonly string[]) => Promise<void>) | undefined;
  maxBodyBytes: number;
}

export interface DispatchState<Ctx> {
  ctx: Ctx;
  hooks: DispatchHooks<Ctx> | undefined;
  invalidateCache: ((tags: readonly string[]) => Promise<void>) | undefined;
  maxBodyBytes: number;
  scope: RequestScope;
  snapshot: RequestSnapshot | null;
}

export function createDispatchState<Ctx>(
  request: Request,
  base: DispatchBase<Ctx>,
): DispatchState<Ctx> {
  const scope = beginRequestScope(request, {
    execution: base.execution,
    transport: "fetch",
  });
  const state: DispatchState<Ctx> = {
    ctx: scopedCtx(base.ctx, scope),
    hooks: base.hooks,
    invalidateCache: base.invalidateCache,
    maxBodyBytes: base.maxBodyBytes,
    scope,
    snapshot: base.hooks !== undefined && hasHookCallbacks(base.hooks) ? scope.snapshot : null,
  };
  const { hooks, snapshot } = state;
  if (hooks?.onAfterError !== undefined && snapshot !== null) {
    scope.onAfterError = (error, info): void => {
      notifyAfterError(hooks, { ctx: state.ctx, error, info, snapshot });
    };
  }
  if (hooks !== undefined && hasHookCallbacks(hooks)) {
    notifyRequest(hooks, { ctx: state.ctx, snapshot: scope.snapshot });
  }
  return state;
}

export function finishDispatch<Ctx>(state: DispatchState<Ctx>, response: Response): Response {
  if (state.hooks !== undefined && state.snapshot !== null) {
    notifyResponse(state.hooks, {
      ctx: state.ctx,
      response,
      snapshot: state.snapshot,
    });
  }
  flushAfter(state.scope);
  return response;
}

export function notFoundResponse<Ctx>(request: Request, base: DispatchBase<Ctx>): Response {
  const state = createDispatchState(request, base);
  const response = stampResponse(json(404, { error: "not_found" }), request, state, []);
  return finishDispatch(state, response);
}
