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

const pageCacheStore = 42 as never;

export default defineServer<AppCtx>({ createCtx, pageCacheStore });
