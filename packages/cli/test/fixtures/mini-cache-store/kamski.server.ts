import { defineServer } from "@kamski-js/frontend";

class Counter {
  public count = 0;
}

export interface AppCtx {
  counter: Counter;
}

export function createCtx(): AppCtx {
  return { counter: new Counter() };
}

function pageCacheStore(): never {
  throw new Error("the declared page cache store factory was resolved");
}

export default defineServer<AppCtx>({ createCtx, pageCacheStore });
