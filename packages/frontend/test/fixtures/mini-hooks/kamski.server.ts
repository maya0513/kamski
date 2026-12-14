import { defineServer } from "@kamski-js/frontend";

export interface AppCtx {
  greeting: string;
}

export function createCtx(): AppCtx {
  return { greeting: "hello from ctx" };
}

export interface HookRecord {
  ctx: string;
  kind: "error" | "request" | "response";
  path: string;
  status?: number;
}

function records(): HookRecord[] {
  const holder = globalThis as { kamskiHookLog?: HookRecord[] };
  holder.kamskiHookLog ??= [];
  return holder.kamskiHookLog;
}

export const hooks = {
  onError: (_error: unknown, request: { url: string }, ctx: AppCtx): void => {
    records().push({ ctx: ctx.greeting, kind: "error", path: new URL(request.url).pathname });
  },
  onRequest: (request: { url: string }, ctx: AppCtx): void => {
    records().push({ ctx: ctx.greeting, kind: "request", path: new URL(request.url).pathname });
  },
  onResponse: (response: { status: number }, request: { url: string }, ctx: AppCtx): void => {
    records().push({
      ctx: ctx.greeting,
      kind: "response",
      path: new URL(request.url).pathname,
      status: response.status,
    });
  },
};

export default defineServer<AppCtx>({ createCtx, hooks });
