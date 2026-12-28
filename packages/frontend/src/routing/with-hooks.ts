import {
  applyRequestId,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  type DispatchHooks,
} from "@kamski-js/core/internal";

export type { DispatchHooks, RequestSnapshot, ResponseSnapshot } from "@kamski-js/core";

export interface HookEntry {
  getCtx?: (() => Promise<unknown>) | undefined;
}

export async function withHooks(args: {
  entry: HookEntry;
  errorResponse(error: unknown): Promise<Response>;
  hooks: DispatchHooks | null | undefined;
  produce(request: Request): Promise<Response>;
  request: Request;
}): Promise<Response> {
  const hooks = args.hooks ?? null;
  if (hooks === null) {
    try {
      return await args.produce(args.request);
    } catch (error) {
      return args.errorResponse(error);
    }
  }
  const snapshot = requestSnapshot(args.request),
    ctx = args.entry.getCtx === undefined ? undefined : await args.entry.getCtx();
  notifyRequest(hooks, { ctx, snapshot });
  try {
    const response = applyRequestId(await args.produce(args.request), snapshot);
    notifyResponse(hooks, { ctx, response, snapshot });
    return response;
  } catch (error) {
    notifyError(hooks, { ctx, error, snapshot });
    return applyRequestId(await args.errorResponse(error), snapshot);
  }
}
