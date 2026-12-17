import { defineServer, mutable } from "@kamski-js/frontend";

export interface AppCtx {
  counter: { count: number };
}

export function createCtx(): AppCtx {
  return { counter: mutable({ count: 0 }) };
}

const pageCacheStore = 42 as never;

export default defineServer<AppCtx>({ createCtx, pageCacheStore });
