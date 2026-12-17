import { defineServer, mutable } from "@kamski-js/frontend";

export interface AppCtx {
  counter: { count: number };
}

export function createCtx(): AppCtx {
  return { counter: mutable({ count: 0 }) };
}

export default defineServer<AppCtx>({ createCtx });
