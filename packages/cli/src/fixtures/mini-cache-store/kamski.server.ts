import { defineServer, mutable } from "@kamski-js/frontend";

export interface AppCtx {
  counter: { count: number };
}

export function createCtx(): AppCtx {
  return { counter: mutable({ count: 0 }) };
}

function pageCacheStore(): never {
  throw new Error("the declared page cache store factory was resolved");
}

export default defineServer<AppCtx>({ createCtx, pageCacheStore });
