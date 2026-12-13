import { defineServer } from "@kamski-js/frontend";

export interface AppCtx {
  counter: { count: number };
}

export function createCtx(): AppCtx {
  return { counter: { count: 0 } };
}

export default defineServer<AppCtx>({ createCtx });
