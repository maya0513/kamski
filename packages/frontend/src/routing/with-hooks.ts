import {
  applyRequestId,
  beginRequestScope,
  flushAfter,
  notifyAfterError,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  scopedCtx,
  type DispatchHooks,
  type ExecutionContextLike,
} from "@kamski-js/core/internal";

export type { DispatchHooks, RequestSnapshot, ResponseSnapshot } from "@kamski-js/core";

export interface HookEntry {
  getCtx?: (() => Promise<unknown>) | undefined;
}

export async function withHooks(args: {
  entry: HookEntry;
  errorResponse(error: unknown): Promise<Response>;
  execution?: ExecutionContextLike | undefined;
  hooks: DispatchHooks | null | undefined;
  produce(request: Request): Promise<Response>;
  request: Request;
}): Promise<Response> {
  const hooks = args.hooks ?? null;
  const scope = beginRequestScope(args.request, { execution: args.execution });
  if (hooks === null) {
    try {
      const response = await args.produce(args.request);
      flushAfter(scope);
      return response;
    } catch (error) {
      const response = await args.errorResponse(error);
      flushAfter(scope);
      return response;
    }
  }
  const snapshot = requestSnapshot(args.request);
  const held: { ctx: unknown } = { ctx: undefined };
  try {
    const baseCtx = args.entry.getCtx === undefined ? undefined : await args.entry.getCtx();
    held.ctx = scopedCtx(baseCtx, scope);
  } catch (error) {
    notifyError(hooks, { ctx: held.ctx, error, snapshot });
    const response = applyRequestId(await args.errorResponse(error), snapshot);
    flushAfter(scope);
    return response;
  }
  if (hooks.onAfterError !== undefined) {
    scope.onAfterError = (error, info): void => {
      notifyAfterError(hooks, { ctx: held.ctx, error, info, snapshot });
    };
  }
  notifyRequest(hooks, { ctx: held.ctx, snapshot });
  try {
    const response = applyRequestId(await args.produce(args.request), snapshot);
    notifyResponse(hooks, { ctx: held.ctx, response, snapshot });
    flushAfter(scope);
    return response;
  } catch (error) {
    notifyError(hooks, { ctx: held.ctx, error, snapshot });
    const response = applyRequestId(await args.errorResponse(error), snapshot);
    flushAfter(scope);
    return response;
  }
}
